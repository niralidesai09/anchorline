import { alpaca, type AlpacaOrder, type AlpacaPosition } from "./alpaca";
import { currentConfig, kvGet, kvSet, sql } from "./db";
import { marketState, tradingDays, dayIndex, etParts, effectivePublished, type MarketState } from "./market";
import { decide, gateCategory, type DecisionInput } from "./decisions";
import { ingest } from "./news";
import { triage } from "./llm";
import { availableCash, evaluateBuy, planExits, type AccountSnapshot, type OpenOrderSnapshot, type PositionSnapshot, type BuyProposal } from "./riskGate";
import { placeBuy, executeExit } from "./executor";
import { getTrust, learnFromTrade } from "./learn";
import { catchUpSize, computeScore, companyNamed, finalEventType, passMark, sizeFromScore, factorLine, EVENT_WORDS, BUYABLE_EVENTS, TRADE_TARGET, type EventType } from "./scoring";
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
    if (t.status === "open") {
      // A buy can be recorded while still partly filled: keep shares and average price in step with the broker's final fill.
      const buy = orders.find((x) => x.client_order_id === t.client_order_id);
      if (buy && num(buy.filled_qty) > 0 && (num(buy.filled_qty) !== Number(t.qty) || Math.abs(num(buy.filled_avg_price) - Number(t.entry_price)) > 1e-6)) {
        await sql()`update trades set qty = ${num(buy.filled_qty)}, entry_price = ${num(buy.filled_avg_price)} where id = ${t.id}`;
        log.push(`fill update: ${t.symbol} ${t.qty} -> ${buy.filled_qty} shares @ $${num(buy.filled_avg_price).toFixed(2)}`);
        t.qty = num(buy.filled_qty);
        t.entry_price = num(buy.filled_avg_price);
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
  // Bad news about a stock we hold sells it (scored by the AI screen after we bought).
  const bad = open.length ? await sql()`select t.symbol, n.headline from trades t join news_events n on n.symbol = t.symbol
    where t.status = 'open' and n.published_at > t.entry_at and n.score->>'event_type_final' = 'bad_news' and n.source_key <> 'context'` : [];
  for (const r of bad) {
    if (actions.some((a) => a.symbol === r.symbol) || !b.positions.some((p) => p.symbol === r.symbol)) continue;
    actions.push({ kind: "close", symbol: r.symbol as string, reason: `bad news: ${String(r.headline).slice(0, 120)}` });
  }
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
// Entries: ingest -> AI reading -> score -> gate -> execute
// --------------------------------------------------------------------------------------
type EventRow = { id: string; symbol: string; headline: string; url: string; source_key: string; published_at: string | Date };
const dec = (e: EventRow, ms: MarketState, d: Pick<DecisionInput, "stage" | "outcome" | "category" | "reason">) =>
  decide({ id: e.id, symbol: e.symbol, headline: e.headline, url: e.url, sourceKey: e.source_key, publishedAt: e.published_at, now: ms.now, sessionDate: ms.sessionDate, ...d }).catch(() => {});

/** Plain words for why the AI screen turned an item down. Only good news of the seven buyable types goes on. */
function screenVerdict(s: { direction: string; is_stale_or_roundup: boolean; why: string; event_type?: string; ticker_matches?: boolean } | undefined, text: string) {
  if (!s || !s.event_type) return { pass: false, category: "ai_error", reason: "The AI screen gave no answer for this item, so it was not bought.", type: "other" as EventType };
  const type = finalEventType({ event_type: s.event_type, direction: s.direction }, text);
  if (s.ticker_matches === false) return { pass: false, category: "wrong_company", reason: `The story is not about the company that trades under this US symbol, so it was not bought. ${s.why}`, type };
  if (s.is_stale_or_roundup) return { pass: false, category: "roundup", reason: `Round-up, price recap or old news. ${s.why}`, type };
  if (type === "bad_news") return { pass: false, category: "negative", reason: `Bad news for the stock; this pilot only buys (bad news sells a stock we hold). ${s.why}`, type };
  if (s.direction !== "up") return { pass: false, category: "not_specific", reason: `Not clearly good for the stock. ${s.why}`, type };
  if (!(BUYABLE_EVENTS as readonly string[]).includes(type))
    return { pass: false, category: "not_buyable", reason: `${s.event_type === "fda_approval" ? "Not a US FDA approval or a successful Phase 3 trial, so it scores 0" : `Counted as ${EVENT_WORDS[type]}, which scores 0`}. ${s.why}`, type };
  return { pass: true, category: "waiting", reason: `Shortlisted as ${EVENT_WORDS[type]}: ${s.why} Next: the buy score with live prices, then the rule checks.`, type };
}

export async function runEntries(ms: MarketState, cfg: PilotConfig, log: string[], deadline: number) {
  const ing = await ingest(ms.now, ms.sessionDate);
  log.push(`ingest: ${ing.fetched} items, ${ing.created} new events${ing.failures.length ? `, failures: ${ing.failures.join("; ")}` : ""}`);
  if (!ing.alpacaOk) {
    log.push("main news feed down: no new positions this run (exits still run)");
    return;
  }
  // Screening starts 45 minutes before the open so the first buys can be scored at 9:40 ET.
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
    where stage = 'new' and symbol is not null order by published_at desc limit 25`;
  if (fresh.length) {
    try {
      const scored = await triage(fresh.map((e) => ({ id: e.id, symbol: e.symbol, headline: e.headline, summary: e.summary, source_key: e.source_key, published_at: e.published_text })) as never);
      if (!scored.length) throw new Error("the AI screen returned no answers");
      const byId = new Map(scored.map((s) => [s.id, s]));
      let passed = 0;
      for (const e of fresh) {
        const s = byId.get(e.id as string);
        const v = screenVerdict(s, `${e.headline} ${e.summary || ""}`);
        if (s) (s as Record<string, unknown>).event_type_final = v.type;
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
  if (!ms.marketOpen || ms.minutesSinceOpen < 10) return;

  // 2. Score every shortlisted item with live market data, best first.
  const candidates = await sql()`select * from news_events where stage = 'scored' and score ? 'event_type_final' and published_at > ${new Date(ms.now.getTime() - 24 * 3600_000)}
    order by published_at desc limit 250`; // every shortlisted item is rescored each run (older ones were being missed)
  if (!candidates.length) return;
  const tradedEvents = new Set((await sql()`select event_id from trades`).map((r) => r.event_id as string));
  const newToday = (await sql()`select count(*)::int as n from trades where status not in ('failed','cancelled') and created_at::date = ${ms.etDate}::date`)[0].n as number;
  let tradesSoFar = (await sql()`select count(*)::int as n from trades where status not in ('failed','cancelled')`)[0].n as number;
  const pm = passMark(cfg.min_score, { isFinalSession: ms.isFinalSession, minutesToClose: ms.minutesToClose, tradesSoFar });
  if (pm.catchUp) log.push(`catch-up: ${tradesSoFar} of ${TRADE_TARGET} trades so far, pass mark lowered to ${pm.mark}`);
  const snaps = await alpaca.snapshots([...new Set([...candidates.map((c) => c.symbol as string), "SPY"])]);
  const spy = snaps.SPY;
  const spyDayPct = spy?.prevDailyBar?.c && spy?.latestTrade?.p ? ((spy.latestTrade.p - spy.prevDailyBar.c) / spy.prevDailyBar.c) * 100 : 0;
  const gctx = { startEquity: Number(process.env.PILOT_START_EQUITY || 100000), emergencyBrake: process.env.TRADING_HALT === "true", now: ms.now, etDate: ms.etDate, marketOpen: ms.marketOpen, minutesSinceOpen: ms.minutesSinceOpen, minutesToClose: ms.minutesToClose, isFinalSession: ms.isFinalSession, newTradesToday: newToday, alreadyTradedEventIds: tradedEvents };

  type Scored = { c: (typeof candidates)[number]; sym: string; price: number; premove: number; trust: number; score: number; line: string; factors: ReturnType<typeof computeScore>["factors"]; avgVol: number; prevDollar: number };
  const scored: Scored[] = [];
  for (const c of candidates) {
    if (Date.now() > deadline) break;
    const sym = c.symbol as string;
    const snap = snaps[sym];
    const price = snap?.latestTrade?.p || snap?.minuteBar?.c || 0;
    const prevClose = snap?.prevDailyBar?.c || 0;
    const published = new Date(c.published_at);
    let premove = 0;
    if (ms.openAt && published < ms.openAt && (!ms.prevCloseAt || published >= ms.prevCloseAt)) premove = prevClose ? ((price - prevClose) / prevClose) * 100 : 0;
    else {
      // The price when the news came out never changes: look it up once and keep it with the item.
      let atNews = Number(c.score?.ref_price) || null;
      if (!atNews) {
        atNews = await alpaca.priceAt(sym, published.toISOString()).catch(() => null);
        if (atNews) await sql()`update news_events set score = score || ${sql().json({ ref_price: atNews } as never)} where id = ${c.id}`;
      }
      premove = atNews ? ((price - atNews) / atNews) * 100 : 0;
    }
    const eff = effectivePublished(published, ms);
    const avgVol = snap?.avgVolume20 || 0;
    // Relative volume: whole-market volume so far today (16 minutes delayed) against the 20-day average for that much of the day.
    const elapsed = (ms.minutesSinceOpen - 16) / 390;
    const rvol = elapsed >= 0.04 && avgVol > 0 && snap?.todayVolumeSip ? snap.todayVolumeSip / (avgVol * elapsed) : null;
    const trust = await getTrust(c.source_key);
    const sc = c.score || {};
    const { score, factors } = computeScore({
      eventType: sc.event_type_final, direction: sc.direction, aiConfidence: Number(sc.confidence) || 0.3, aiImpact: Number(sc.impact) || 0, aiSurprise: Number(sc.surprise) || 0.3,
      statedAmountUsd: Number(sc.stated_amount_usd) || 0, marketCapUsd: 0, isRumor: !!sc.is_rumor_or_opinion, isAnalyst: !!sc.is_analyst || sc.event_type_final === "analyst_upgrade",
      sourceTrust: trust, hoursOpenSinceNews: (ms.now.getTime() - eff.getTime()) / 3600_000, hoursClosedSinceNews: (eff.getTime() - published.getTime()) / 3600_000,
      movePctSinceNews: premove, rvol, spyDayPct,
    }, (c.corroborations || []).length > 0);
    scored.push({ c, sym, price, premove, trust, score, factors, line: factorLine(factors, score), avgVol, prevDollar: (snap?.prevDailyBar?.v || 0) * prevClose });
  }
  scored.sort((x, y) => y.score - x.score);

  for (const s of scored) {
    if (Date.now() > deadline) break;
    const { c, sym, price, premove, trust, score } = s;
    const published = new Date(c.published_at);
    // Once the 20th trade is in, the lowered pass mark no longer applies.
    if (score < pm.mark || (pm.catchUp && tradesSoFar >= TRADE_TARGET && score < cfg.min_score)) {
      // Below the pass mark: no broker calls needed. Record it once; it is rescored every run while fresh.
      if (c.reject_reason !== "gate: low score") {
        await sql()`update news_events set reject_reason = ${"gate: low score"} where id = ${c.id}`;
        await dec(c as EventRow, ms, { stage: "risk_gate", outcome: "waiting", category: "low_score",
          reason: `Buy score ${score} is below the pass mark ${pm.mark} (${s.line}). It is rescored while the news is fresh.` });
      }
      continue;
    }
    const asset = await alpaca.asset(sym).catch(() => null);
    const b = await brokerState();
    const proposal: BuyProposal = {
      eventId: c.id, symbol: sym, price, sector: normalizeSector(c.score?.sector), newsUrl: c.url,
      newsPublishedAt: effectivePublished(published, ms).toISOString(),
      confidence: s.factors.confidence,
      sizePct: ms.isFinalSession ? catchUpSize(sizeFromScore(score, pm.mark, cfg.buy_target_pct), (availableCash(b.account, b.orders, cfg) / b.account.equity) * 100, TRADE_TARGET - tradesSoFar) : sizeFromScore(score, pm.mark, cfg.buy_target_pct),
      assetClass: asset?.class || "unknown", tradable: !!asset?.tradable,
      prevDayDollarVolume: s.prevDollar, avgDailyVolume: s.avgVol, premovePct: premove, score, passMark: pm.mark,
      companyNamed: companyNamed(asset?.name || "", `${c.headline} ${c.summary || ""} ${(c.content || "").slice(0, 1500)}`),
    };
    const decision = evaluateBuy(proposal, b.account, b.positions, b.orders, cfg, gctx);
    if (!decision.ok) {
      const g = gateCategory(decision.reasons);
      // Score, timing and capacity can change (prices, volume, pass mark): keep it shortlisted. Quality reasons are final.
      const retryable = decision.reasons.every((r) => /^(min_score|market_open|entry_window|daily_trade_cap|open_position_cap|cash_never_negative|qty_positive|sector_cap|daily_loss_limit|confidence)/.test(r));
      const note = decision.reasons.some((r) => r.startsWith("min_score")) ? "low score" : g.category;
      const prev = (c.reject_reason as string | null) || "";
      await sql()`update news_events set stage = ${retryable ? "scored" : "skipped"}, reject_reason = ${`gate: ${note}`} where id = ${c.id}`;
      // Log a decision only when the verdict changes, not every minute.
      if (prev !== `gate: ${note}`) {
        await dec(c as EventRow, ms, { stage: "risk_gate", outcome: retryable ? "waiting" : "blocked", category: g.category,
          reason: g.category === "low_score" ? `Buy score ${score} is below the pass mark ${pm.mark} (${s.line}). It is rescored while the news is fresh.`
            : retryable ? `Scored ${score}, but ${g.words}. It will be tried again while it is still fresh.` : `Not bought (score ${score}): ${g.words}.` });
        if (!retryable) log.push(`skip ${sym}: ${decision.reasons.join("; ").slice(0, 200)}`);
      }
      if (/^(market_open|entry_window|daily_trade_cap|open_position_cap|daily_loss_limit)/.test(decision.reasons[0] || "") && retryable) break; // shared limits: no other candidate can pass either
      continue;
    }
    const sc = c.score || {};
    const typeWords = EVENT_WORDS[sc.event_type_final] || "news";
    const reason = `${typeWords[0].toUpperCase()}${typeWords.slice(1)}: ${sc.why || c.headline} Buy score ${score} (pass mark ${pm.mark}${pm.catchUp ? ", lowered to catch up to 20 trades" : ""}).`;
    const r = await placeBuy(proposal, decision, {
      headline: c.headline, url: c.url, sourceKey: c.source_key, newsPublishedAt: published.toISOString(), reason,
      bull: `Score breakdown: ${s.line}.`, bear: `Size ${proposal.sizePct}% of the portfolio (5% at the pass mark, up to ${cfg.buy_target_pct}% at a score of 0.8).`,
      evidenceQuote: c.headline, catalystType: sc.event_type_final, newsSnapshot: (c.content || c.summary || "").slice(0, 4000), confidence: s.factors.confidence, expectedMovePct: cfg.take_profit_pct,
      exitPlan: `Stop-loss $${decision.stopPrice} (-${cfg.stop_loss_pct}%), take-profit $${decision.takeProfitPrice} (+${cfg.take_profit_pct}%), bad news about the stock sells it, and it is sold by the close of trading day ${cfg.max_hold_days} or the end of the pilot, whichever comes first.`,
      sector: proposal.sector,
      sourceTrust: trust,
    });
    await sql()`update news_events set stage = ${r.placed ? "traded" : "skipped"}, reject_reason = ${r.placed ? null : r.note},
      score = ${sql().json({ ...sc, buy_score: score, factors: s.factors, pass_mark: pm.mark } as never)} where id = ${c.id}`;
    await dec(c as EventRow, ms, r.placed
      ? { stage: "executed", outcome: "bought", category: "bought", reason: `Bought ${decision.qty} shares: ${reason}` }
      : { stage: "risk_gate", outcome: "blocked", category: "rules", reason: `The order was not placed: ${r.note}` });
    log.push(r.placed ? `BUY ${decision.qty} ${sym} (~$${Math.round(decision.qty * price)}) score ${score}: ${s.line}` : `buy not placed for ${sym}: ${r.note}`);
    tradedEvents.add(c.id);
    gctx.newTradesToday++;
    if (r.placed) tradesSoFar++;
  }
}

export async function lastHeartbeat() {
  return kvGet<{ at: string; ok: boolean; summary: string }>("heartbeat");
}
export async function setHeartbeat(ok: boolean, summary: string) {
  await kvSet("heartbeat", { at: new Date().toISOString(), ok, summary });
}

export { currentConfig, marketState };
