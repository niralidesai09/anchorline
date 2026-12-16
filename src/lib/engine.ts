import { quoteFound } from "./evidence";
import { alpaca, type AlpacaOrder, type AlpacaPosition } from "./alpaca";
import { currentConfig, kvGet, kvSet, sql } from "./db";
import { marketState, tradingDays, dayIndex, etParts, effectivePublished, type MarketState } from "./market";
import { decide, gateCategory, type DecisionInput } from "./decisions";
import { ingest } from "./news";
import { triage, debate, BudgetExceeded } from "./llm";
import { evaluateBuy, planExits, type AccountSnapshot, type OpenOrderSnapshot, type PositionSnapshot, type BuyProposal } from "./riskGate";
import { placeBuy, executeExit } from "./executor";
import { getTrust, learnFromTrade, sizeFor, MIN_TRUST_TO_TRADE } from "./learn";
import { normalizeSector, type PilotConfig } from "./config";

const num = (s: string | null | undefined) => (s == null ? 0 : Number(s));

export async function brokerState() {
  const [acct, positions, open] = await Promise.all([alpaca.account(), alpaca.positions(), alpaca.openOrders()]);
  const account: AccountSnapshot = { equity: num(acct.equity), cash: num(acct.cash), lastEquity: num(acct.last_equity) };
  const sectors = await sql()`select symbol, sector from trades where status in ('open','submitted')`;
  const sectorOf = new Map(sectors.map((r) => [r.symbol as string, r.sector as string | null]));
  const pos: PositionSnapshot[] = positions.map((p: AlpacaPosition) => ({
    symbol: p.symbol, qty: num(p.qty), marketValue: num(p.market_value), currentPrice: num(p.current_price), sector: normalizeSector(sectorOf.get(p.symbol)),
  }));
  const orders: OpenOrderSnapshot[] = [];
  for (const o of open) {
    // A parent buy that has not filled yet reserves cash. Filled parents' legs are sells.
    if (o.side === "buy" && !["filled", "canceled"].includes(o.status)) {
      orders.push({ symbol: o.symbol, side: "buy", qty: num(o.qty) - num(o.filled_qty), estPrice: num(o.limit_price) || pos.find((x) => x.symbol === o.symbol)?.currentPrice || 0 });
    }
  }
  // Market buys have no limit price: price them from a snapshot so the cash check is honest.
  const unpriced = orders.filter((o) => !o.estPrice).map((o) => o.symbol);
  if (unpriced.length) {
    const snaps = await alpaca.snapshots(unpriced);
    for (const o of orders) if (!o.estPrice) o.estPrice = snaps[o.symbol]?.latestTrade?.p || 0;
  }
  return { raw: acct, account, positions: pos, orders, openRaw: open };
}

// --------------------------------------------------------------------------------------
// Reconcile our trade records with what the broker actually did
// --------------------------------------------------------------------------------------
async function spyReturn(fromIso: string, toIso: string): Promise<number> {
  const [a, b] = await Promise.all([alpaca.priceAt("SPY", fromIso), alpaca.priceAt("SPY", toIso)]);
  if (!a || !b) return 0;
  return ((b - a) / a) * 100;
}

export async function reconcile(log: string[]) {
  const days = await tradingDays();
  const pending = await sql()`select * from trades where status in ('submitting','submitted','open')`;
  if (!pending.length) return;
  const positions = await alpaca.positions();
  const held = new Map(positions.map((p) => [p.symbol, p]));
  const earliest = pending.reduce((m, t) => (new Date(t.created_at) < m ? new Date(t.created_at) : m), new Date());
  const orders: AlpacaOrder[] = await alpaca.ordersSince(new Date(earliest.getTime() - 60000).toISOString());
  const flat: AlpacaOrder[] = [];
  for (const o of orders) {
    flat.push(o);
    for (const l of o.legs || []) flat.push(l);
  }

  for (const t of pending) {
    if (t.status === "submitting" || t.status === "submitted") {
      const o = orders.find((x) => x.client_order_id === t.client_order_id) || (await alpaca.orderByClientId(t.client_order_id).catch(() => null));
      if (!o) {
        if (Date.now() - new Date(t.created_at).getTime() > 5 * 60000) {
          await sql()`update trades set status = 'failed', exit_reason = 'order never reached the broker' where id = ${t.id}`;
        }
        continue;
      }
      if (num(o.filled_qty) > 0 && (o.status === "filled" || ["canceled", "expired"].includes(o.status) || held.has(t.symbol))) {
        const entryDate = etParts(new Date(o.filled_at || o.submitted_at)).date;
        await sql()`update trades set status = 'open', alpaca_order_id = ${o.id}, qty = ${num(o.filled_qty)}, entry_price = ${num(o.filled_avg_price)},
          entry_at = ${o.filled_at || o.submitted_at}, entry_date = ${entryDate}, entry_day_index = ${dayIndex(days, entryDate)} where id = ${t.id}`;
        log.push(`filled: bought ${o.filled_qty} ${t.symbol} @ $${num(o.filled_avg_price).toFixed(2)}`);
        t.status = "open";
        t.entry_at = o.filled_at || o.submitted_at;
        t.entry_price = num(o.filled_avg_price);
        t.qty = num(o.filled_qty);
      } else if (["canceled", "expired", "rejected"].includes(o.status)) {
        await sql()`update trades set status = 'cancelled', exit_reason = ${`order ${o.status}`} where id = ${t.id}`;
        continue;
      }
    }
    if (t.status === "open" && !held.has(t.symbol)) {
      // Position gone: find the sell fills after entry.
      const sells = flat.filter((o) => o.symbol === t.symbol && o.side === "sell" && num(o.filled_qty) > 0 && o.filled_at && new Date(o.filled_at) >= new Date(t.entry_at));
      if (!sells.length) continue; // fill not visible yet
      const qty = sells.reduce((s, o) => s + num(o.filled_qty), 0);
      const exitPrice = sells.reduce((s, o) => s + num(o.filled_qty) * num(o.filled_avg_price), 0) / qty;
      const exitAt = sells.map((o) => o.filled_at!).sort().at(-1)!;
      const leg = sells.find((o) => o.order_class === "bracket" || o.type === "limit" || o.type === "stop");
      const manual = await kvGet<{ reason: string }>(`exit_reason:${t.symbol}`);
      const exitReason =
        leg && leg.type === "limit" ? "take-profit target hit" : leg && leg.type === "stop" ? "stop-loss hit" : manual?.reason || "closed";
      const ret = ((exitPrice - t.entry_price) / t.entry_price) * 100;
      const pnl = (exitPrice - t.entry_price) * t.qty;
      const spy = await spyReturn(t.entry_at, exitAt).catch(() => 0);
      await sql()`update trades set status = 'closed', exit_price = ${exitPrice}, exit_at = ${exitAt}, exit_reason = ${exitReason},
        pnl = ${pnl}, return_pct = ${ret}, spy_return_pct = ${spy}, excess_return_pct = ${ret - spy} where id = ${t.id}`;
      await sql()`delete from kv where k = ${`exit_reason:${t.symbol}`}`;
      const why = await learnFromTrade({ id: t.id, symbol: t.symbol, source_key: t.source_key, return_pct: ret, spy_return_pct: spy });
      log.push(`closed ${t.symbol} ${ret >= 0 ? "+" : ""}${ret.toFixed(2)}% (${exitReason}). ${why}`);
    }
  }
}

// --------------------------------------------------------------------------------------
// Exits
// --------------------------------------------------------------------------------------
export async function runExits(ms: MarketState, cfg: PilotConfig, log: string[]) {
  if (!ms.marketOpen) return;
  const b = await brokerState();
  const open = await sql()`select id, symbol, entry_day_index, stop_price, take_profit_price from trades where status = 'open'`;
  const trades = open.map((t) => ({ tradeId: t.id as string, symbol: t.symbol as string, entryTradingDayIndex: (t.entry_day_index as number) ?? ms.todayIndex }));
  const actions = planExits(trades, b.positions, b.account, cfg, {
    todayTradingDayIndex: ms.todayIndex, marketOpen: ms.marketOpen, minutesToClose: ms.minutesToClose, isFinalSession: ms.isFinalSession,
  });
  // Software backstop for stop/target in case a bracket leg is missing (e.g. after a trim).
  for (const t of open) {
    if (actions.some((a) => a.symbol === t.symbol)) continue;
    const p = b.positions.find((x) => x.symbol === t.symbol);
    const hasLegs = b.openRaw.some((o) => o.symbol === t.symbol || (o.legs || []).some((l) => l.symbol === t.symbol && l.status !== "filled"));
    if (!p || hasLegs) continue;
    if (t.stop_price && p.currentPrice <= t.stop_price) actions.push({ kind: "close", symbol: t.symbol, reason: "stop-loss hit (software backstop)" });
    else if (t.take_profit_price && p.currentPrice >= t.take_profit_price) actions.push({ kind: "close", symbol: t.symbol, reason: "take-profit target hit (software backstop)" });
  }
  for (const a of actions) {
    try {
      log.push(await executeExit(a, b.positions.find((x) => x.symbol === a.symbol)?.qty || 0));
    } catch (e) {
      log.push(`EXIT FAILED ${a.symbol}: ${String(e).slice(0, 200)}`);
    }
  }
}

// --------------------------------------------------------------------------------------
// Entries: ingest -> triage -> debate -> gate -> execute
// --------------------------------------------------------------------------------------
type EventRow = { id: string; symbol: string; headline: string; url: string; source_key: string; published_at: string | Date };
const dec = (e: EventRow, ms: MarketState, d: Pick<DecisionInput, "stage" | "outcome" | "category" | "reason">) =>
  decide({ id: e.id, symbol: e.symbol, headline: e.headline, url: e.url, sourceKey: e.source_key, publishedAt: e.published_at, now: ms.now, sessionDate: ms.sessionDate, ...d }).catch(() => {});

/** Plain words for why the AI screen turned an item down. */
function screenVerdict(s: { tradeable: boolean; direction: string; materiality: number; is_rumor_or_opinion: boolean; is_stale_or_roundup: boolean; why: string } | undefined) {
  if (!s) return { pass: false, category: "ai_error", reason: "The AI screen gave no answer for this item, so it was not bought." };
  const m = `materiality ${Math.round(s.materiality)}/10`;
  if (s.is_rumor_or_opinion) return { pass: false, category: "rumour", reason: `Rumour or opinion, not a confirmed event. ${s.why}` };
  if (s.is_stale_or_roundup) return { pass: false, category: "roundup", reason: `Round-up, price recap or old news. ${s.why}` };
  if (s.direction === "down") return { pass: false, category: "negative", reason: `Bad news for the stock; this pilot only buys. ${s.why}` };
  if (!s.tradeable || s.direction !== "up") return { pass: false, category: "not_specific", reason: `Not a specific event likely to lift the stock. ${s.why}` };
  if (s.materiality < 6) return { pass: false, category: "low_materiality", reason: `Real news but too small to move the stock (${m}). ${s.why}` };
  return { pass: true, category: "waiting", reason: `Passed the AI screen (${m}): ${s.why} Next: risk checks and a bull/bear debate.` };
}

function rulesSummary(c: PilotConfig) {
  return `max ${c.max_position_pct}% per stock, hold at most ${c.max_hold_days} trading days, stop-loss ${c.stop_loss_pct}%, take-profit ${c.take_profit_pct}%, no margin, no shorting` +
    (c.banned_symbols.length ? `, banned: ${c.banned_symbols.join(",")}` : "") +
    (c.excluded_sectors.length ? `, excluded sectors: ${c.excluded_sectors.join(",")}` : "");
}

export async function runEntries(ms: MarketState, cfg: PilotConfig, log: string[], deadline: number) {
  const ing = await ingest(ms.now, ms.sessionDate);
  log.push(`ingest: ${ing.fetched} items, ${ing.created} new events${ing.failures.length ? `, failures: ${ing.failures.join("; ")}` : ""}`);
  if (!ing.alpacaOk) {
    log.push("main news feed down: no new positions this run (exits still run)");
    return;
  }
  // Screening starts 45 minutes before the open so the first debates can run at 9:35 ET.
  const screening = ms.inPilot && ms.isTradingDay && !!ms.openAt && !!ms.closeAt &&
    ms.now.getTime() >= ms.openAt.getTime() - 45 * 60_000 && ms.now < ms.closeAt;
  if (!screening) return;
  if (cfg.trading_paused || cfg.sell_everything) {
    log.push(cfg.sell_everything ? "sell-everything in force: no new buys" : "new buys paused by rule config");
    return;
  }

  // 0. Free check first: news the market could have acted on more than max_news_age_minutes ago is stale. No AI cost.
  const pending = await sql()`select id, symbol, headline, url, source_key, published_at from news_events where stage = 'new' and symbol is not null`;
  let stale = 0;
  for (const e of pending) {
    const eff = effectivePublished(new Date(e.published_at), ms);
    const age = (ms.now.getTime() - eff.getTime()) / 60000;
    if (age > cfg.max_news_age_minutes) {
      stale++;
      await sql()`update news_events set stage = 'rejected', reject_reason = ${`stale: ${Math.round(age)} min old, limit ${cfg.max_news_age_minutes}`} where id = ${e.id}`;
      await dec(e as EventRow, ms, { stage: "screened", outcome: "skipped", category: "stale",
        reason: `Too old: the market could act on it ${Math.round(age / 60 * 10) / 10} hours ago; the limit is ${Math.round(cfg.max_news_age_minutes / 60 * 10) / 10} hours.` });
    }
  }
  if (stale) log.push(`stale filter: ${stale} items too old to trade`);

  // 1. Cheap triage of new events
  const fresh = await sql()`select id, symbol, headline, summary, url, source_key, published_at, published_at::text as published_text from news_events
    where stage = 'new' and symbol is not null order by published_at desc limit 40`;
  if (fresh.length) {
    try {
      const scored = await triage(fresh.map((e) => ({ id: e.id, symbol: e.symbol, headline: e.headline, summary: e.summary, source_key: e.source_key, published_at: e.published_text })) as never);
      if (!scored.length) throw new Error("the AI screen returned no answers");
      const byId = new Map(scored.map((s) => [s.id, s]));
      let passed = 0;
      for (const e of fresh) {
        const s = byId.get(e.id as string);
        const v = screenVerdict(s);
        if (v.pass) passed++;
        await sql()`update news_events set stage = ${v.pass ? "scored" : "rejected"}, score = ${sql().json((s || null) as never)},
          reject_reason = ${v.pass ? null : `triage: ${v.reason}`} where id = ${e.id}`;
        await dec(e as EventRow, ms, { stage: "screened", outcome: v.pass ? "waiting" : "skipped", category: v.category, reason: v.reason });
      }
      log.push(`triage: ${passed}/${fresh.length} worth a closer look`);
    } catch (e) {
      log.push(`triage failed: ${String(e).slice(0, 160)} — no new positions this run`);
      return;
    }
  }
  if (!ms.marketOpen || ms.minutesSinceOpen < 5) return;

  // 2. Candidates: freshest first, at most 2 debates per run (time and cost)
  const candidates = await sql()`select * from news_events where stage = 'scored' and published_at > ${new Date(ms.now.getTime() - 24 * 3600_000)}
    order by (score->>'materiality')::float desc, published_at desc limit 6`;
  if (!candidates.length) return;
  const macro = (await sql()`select headline from news_events where stage = 'context' and published_at > ${new Date(ms.now.getTime() - 36 * 3600_000)} order by published_at desc limit 5`).map((r) => r.headline as string);
  const tradedEvents = new Set((await sql()`select event_id from trades`).map((r) => r.event_id as string));
  const newToday = (await sql()`select count(*)::int as n from trades where status not in ('failed','cancelled') and created_at::date = ${ms.etDate}::date`)[0].n as number;
  const snaps = await alpaca.snapshots([...new Set(candidates.map((c) => c.symbol as string))]);

  let debates = 0;
  for (const c of candidates) {
    if (Date.now() > deadline || debates >= 2) break;
    const sym = c.symbol as string;
    const snap = snaps[sym];
    const price = snap?.latestTrade?.p || snap?.minuteBar?.c || 0;
    const prevClose = snap?.prevDailyBar?.c || 0;
    const published = new Date(c.published_at);
    let premove = 0;
    if (ms.openAt && published < ms.openAt && (!ms.prevCloseAt || published >= ms.prevCloseAt)) premove = prevClose ? ((price - prevClose) / prevClose) * 100 : 0;
    else {
      const atNews = await alpaca.priceAt(sym, published.toISOString()).catch(() => null);
      premove = atNews ? ((price - atNews) / atNews) * 100 : 0;
    }
    const asset = await alpaca.asset(sym).catch(() => null);
    const trust = await getTrust(c.source_key);
    const b = await brokerState();
    const base: BuyProposal = {
      eventId: c.id, symbol: sym, price, sector: normalizeSector(c.score?.sector), newsUrl: c.url,
      // Pre-market news counts from the open: the regular session had no chance to react yet.
      newsPublishedAt: effectivePublished(published, ms).toISOString(),
      confidence: 1, sizePct: sizeFor(cfg.buy_target_pct, trust, 1), assetClass: asset?.class || "unknown", tradable: !!asset?.tradable,
      prevDayDollarVolume: (snap?.prevDailyBar?.v || 0) * (snap?.prevDailyBar?.c || 0), premovePct: premove,
    };
    const gctx = { startEquity: Number(process.env.PILOT_START_EQUITY || 100000), emergencyBrake: process.env.TRADING_HALT === "true", now: ms.now, etDate: ms.etDate, marketOpen: ms.marketOpen, minutesSinceOpen: ms.minutesSinceOpen, minutesToClose: ms.minutesToClose, isFinalSession: ms.isFinalSession, newTradesToday: newToday, alreadyTradedEventIds: tradedEvents };

    // Pre-check everything except the model's judgement before paying for a debate.
    const pre = evaluateBuy(base, b.account, b.positions, b.orders, cfg, gctx);
    if (!pre.ok || trust < MIN_TRUST_TO_TRADE) {
      const why = trust < MIN_TRUST_TO_TRADE ? `source trust ${trust.toFixed(2)} below ${MIN_TRUST_TO_TRADE}` : pre.reasons.join("; ");
      // Timing/capacity reasons may clear later; quality reasons are final.
      const retryable = pre.reasons.every((r) => /^(market_open|entry_window|daily_trade_cap|open_position_cap|cash_never_negative|qty_positive|sector_cap|daily_loss_limit)/.test(r));
      await sql()`update news_events set stage = ${retryable && trust >= MIN_TRUST_TO_TRADE ? "scored" : "skipped"}, reject_reason = ${`gate: ${why}`} where id = ${c.id}`;
      const g = trust < MIN_TRUST_TO_TRADE ? { category: "low_trust", words: `the source's trust score (${Math.round(trust * 100)}) is below the ${Math.round(MIN_TRUST_TO_TRADE * 100)} minimum` } : gateCategory(pre.reasons);
      await dec(c as EventRow, ms, { stage: "risk_gate", outcome: retryable && trust >= MIN_TRUST_TO_TRADE ? "waiting" : "blocked", category: g.category,
        reason: retryable && trust >= MIN_TRUST_TO_TRADE ? `Good news, but ${g.words}. It will be tried again while it is still fresh.` : `Not bought: ${g.words}.` });
      if (!retryable) log.push(`skip ${sym}: ${why}`);
      if (retryable) break; // capacity/timing is shared by all candidates
      continue;
    }

    debates++;
    let d;
    try {
      d = await debate({
        symbol: sym, headline: c.headline, summary: c.summary || "", content: c.content || "", url: c.url, sourceKey: c.source_key, sourceTrust: trust,
        publishedAt: published.toISOString(), corroborations: (c.corroborations || []).length, price,
        dayChangePct: prevClose ? ((price - prevClose) / prevClose) * 100 : 0, premovePct: premove, macro,
        customInstructions: cfg.custom_instructions, rulesSummary: rulesSummary(cfg),
      });
    } catch (e) {
      if (e instanceof BudgetExceeded) {
        log.push(String(e.message));
        return;
      }
      log.push(`debate failed for ${sym}: ${String(e).slice(0, 160)}`);
      await dec(c as EventRow, ms, { stage: "debated", outcome: "waiting", category: "ai_error", reason: "The AI debate failed, so nothing was bought. It may be tried again while the news is fresh." });
      continue;
    }
    await sql()`update news_events set debate = ${sql().json(d as never)} where id = ${c.id}`;
    // The judge must quote the article word for word; a quote code cannot find means SKIP.
    if (d.judge && d.judge.decision === "buy" && !quoteFound(d.judge.evidence_quote, c.headline, c.summary || "", c.content || "")) {
      await sql()`update news_events set stage = 'skipped', reject_reason = ${"evidence quote not found word for word in the article"} where id = ${c.id}`;
      log.push(`skip ${sym}: judge's evidence quote not found in the article`);
      await dec(c as EventRow, ms, { stage: "debated", outcome: "skipped", category: "no_quote", reason: "The AI judge wanted to buy but its quote was not in the article word for word, so code said skip." });
      continue;
    }
    if (!d.judge || d.judge.decision !== "buy") {
      await sql()`update news_events set stage = 'skipped', reject_reason = ${`judge: ${d.judge?.reason || "no verdict"}`} where id = ${c.id}`;
      log.push(`judge skipped ${sym}: ${d.judge?.reason?.slice(0, 120)}`);
      await dec(c as EventRow, ms, { stage: "debated", outcome: "skipped", category: "judge_skip", reason: `After the bull/bear debate the judge said skip: ${d.judge?.reason || "no verdict"}` });
      continue;
    }
    const proposal: BuyProposal = { ...base, confidence: d.judge.confidence, sizePct: sizeFor(cfg.buy_target_pct, trust, d.judge.confidence) };
    const fresh2 = await brokerState();
    const decision = evaluateBuy(proposal, fresh2.account, fresh2.positions, fresh2.orders, cfg, gctx);
    if (!decision.ok) {
      await sql()`update news_events set stage = 'skipped', reject_reason = ${`gate after debate: ${decision.reasons.join("; ")}`} where id = ${c.id}`;
      log.push(`gate blocked ${sym}: ${decision.reasons.join("; ")}`);
      const g = gateCategory(decision.reasons);
      await dec(c as EventRow, ms, { stage: "risk_gate", outcome: "blocked", category: g.category, reason: `The judge said buy (${Math.round(d.judge.confidence * 100)}% confident), but ${g.words}.` });
      continue;
    }
    const r = await placeBuy(proposal, decision, {
      headline: c.headline, url: c.url, sourceKey: c.source_key, newsPublishedAt: published.toISOString(), reason: d.judge.reason,
      bull: d.bull, bear: d.bear, evidenceQuote: d.judge.evidence_quote, catalystType: d.judge.catalyst_type, newsSnapshot: (c.content || c.summary || "").slice(0, 4000), confidence: d.judge.confidence, expectedMovePct: d.judge.expected_move_pct,
      exitPlan: `${d.judge.exit_plan} Stop-loss $${decision.stopPrice}, take-profit $${decision.takeProfitPrice}, and sold by the close of trading day ${cfg.max_hold_days} at the latest.`,
      sector: proposal.sector,
      sourceTrust: trust,
    });
    await sql()`update news_events set stage = ${r.placed ? "traded" : "skipped"}, reject_reason = ${r.placed ? null : r.note} where id = ${c.id}`;
    await dec(c as EventRow, ms, r.placed
      ? { stage: "executed", outcome: "bought", category: "bought", reason: `Bought ${decision.qty} shares: ${d.judge.reason}` }
      : { stage: "risk_gate", outcome: "blocked", category: "rules", reason: `The order was not placed: ${r.note}` });
    log.push(r.placed ? `BUY ${decision.qty} ${sym} (~$${Math.round(decision.qty * price)}): ${d.judge.reason}` : `buy not placed for ${sym}: ${r.note}`);
    tradedEvents.add(c.id);
  }
}

export async function lastHeartbeat() {
  return kvGet<{ at: string; ok: boolean; summary: string }>("heartbeat");
}
export async function setHeartbeat(ok: boolean, summary: string) {
  await kvSet("heartbeat", { at: new Date().toISOString(), ok, summary });
}

export { currentConfig, marketState };
