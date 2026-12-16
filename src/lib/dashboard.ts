import { alpaca } from "./alpaca";
import { ensureSchema, sql, currentConfig, kvGet } from "./db";
import { PILOT_START, PILOT_END, etParts, marketState, tradingDays, dayIndex } from "./market";
import { ABSOLUTE_LIMITS } from "./config";
import { opt, KARTHIK_EMAIL } from "./env";
import { funnel, funnelSentence } from "./decisions";
import { DEFAULT_TRUST } from "./learn";
import type { MarketState } from "./market";

export const START_EQUITY = Number(opt("PILOT_START_EQUITY", "100000"));

/** SAMPLE ownership split across the 14 families (labelled as sample everywhere it is shown). */
export const FAMILIES = [12, 10, 9, 9, 8, 8, 7, 7, 6, 6, 5, 5, 4, 4].map((pct, i) => ({ id: i + 1, name: `Family ${i + 1}`, pct }));
export const SAMPLE_FAMILY = FAMILIES[2]; // Family 3, 9%

export interface Point { t: number; v: number }

export async function overview() {
  await ensureSchema();
  const [acct, positions, hist, spyBars] = await Promise.all([
    alpaca.account(),
    alpaca.positions(),
    alpaca.portfolioHistory("1M", "1H").catch(() => null),
    alpaca.dailyCloses("SPY", PILOT_START, etParts(new Date()).date).catch(() => []),
  ]);
  const equity = Number(acct.equity);
  const lastEquity = Number(acct.last_equity);
  const startMs = new Date(`${PILOT_START}T14:30:00Z`).getTime();
  const series: Point[] = [];
  if (hist) hist.timestamp.forEach((t, i) => { const v = hist.equity[i]; if (v != null && t * 1000 >= startMs - 86400_000) series.push({ t: t * 1000, v }); });
  series.push({ t: Date.now(), v: equity });

  let spyNow: number | null = null;
  const spySnap = await alpaca.snapshots(["SPY"]).catch(() => ({} as Record<string, never>));
  const spyS = (spySnap as Record<string, { latestTrade?: { p: number }; prevDailyBar?: { c: number } }>)["SPY"];
  spyNow = spyS?.latestTrade?.p ?? null;
  const spyPrev = spyS?.prevDailyBar?.c ?? null;
  const spyDayPct = spyNow && spyPrev ? ((spyNow - spyPrev) / spyPrev) * 100 : null;
  const spyStart = spyBars.length ? spyBars[0].o : null;
  const spyPct = spyStart && spyNow ? ((spyNow - spyStart) / spyStart) * 100 : null;
  // The S&P 500 (SPY) as if the $100,000 had been put in it at the pilot's first open: the benchmark line on the chart.
  const spySeries: Point[] = [];
  if (spyStart) {
    spySeries.push({ t: startMs, v: START_EQUITY });
    for (const b of spyBars) spySeries.push({ t: new Date(b.t).getTime() + 6.5 * 3600_000, v: START_EQUITY * (b.c / spyStart) });
    if (spyNow) spySeries.push({ t: Date.now(), v: START_EQUITY * (spyNow / spyStart) });
  }
  if (series.length < 2) series.unshift({ t: startMs, v: START_EQUITY });

  return {
    equity, lastEquity, cash: Number(acct.cash), spySeries, startMs, spyNow, spyDayPct,
    dayChange: equity - lastEquity, dayPct: lastEquity ? ((equity - lastEquity) / lastEquity) * 100 : 0,
    totalChange: equity - START_EQUITY, totalPct: ((equity - START_EQUITY) / START_EQUITY) * 100,
    spyPct, series, positions,
  };
}

export async function tradesAll() {
  return sql()`select * from trades where status not in ('failed','cancelled','submitting') order by coalesce(entry_at, created_at) desc`;
}
export async function tradeStats() {
  const [r] = await sql()`select count(*) filter (where status='closed')::int as closed, count(*) filter (where status='open')::int as open,
    count(*) filter (where status='closed' and pnl > 0)::int as wins, coalesce(sum(pnl) filter (where status='closed'),0)::float as realised,
    max(return_pct) filter (where status='closed') as best, min(return_pct) filter (where status='closed') as worst from trades`;
  const [best] = await sql()`select symbol, return_pct, pnl from trades where status='closed' order by pnl desc limit 1`;
  const [worst] = await sql()`select symbol, return_pct, pnl from trades where status='closed' order by pnl asc limit 1`;
  return { ...r, bestTrade: best || null, worstTrade: worst || null } as {
    closed: number; open: number; wins: number; realised: number;
    bestTrade: { symbol: string; return_pct: number; pnl: number } | null; worstTrade: { symbol: string; return_pct: number; pnl: number } | null;
  };
}
/** The decisions log, newest first, optionally filtered by a search word (ticker, headline, source or reason). */
export async function decisionsLog(q = "", limit = 40) {
  const like = `%${q.trim().slice(0, 60)}%`;
  return q.trim()
    ? sql()`select * from decisions where outcome <> 'waiting' and (symbol ilike ${like} or headline ilike ${like} or reason ilike ${like} or source_key ilike ${like} or category ilike ${like})
        order by updated_at desc limit ${limit}`
    : sql()`select * from decisions where outcome <> 'waiting' order by updated_at desc limit ${limit}`;
}

/** "Why quiet": the current session's funnel, or the last session that had any decisions. */
export async function quietSummary(ms: MarketState) {
  let f = await funnel(ms.sessionDate);
  let date = ms.sessionDate;
  if (!f.total) {
    const [r] = await sql()`select trading_date::text as d from decisions where trading_date < ${ms.sessionDate} order by trading_date desc limit 1`;
    if (r) { date = r.d; f = await funnel(date); }
  }
  const [w] = await sql()`select count(*)::int as n from decisions where outcome = 'waiting'`;
  return { date, ...f, sentence: funnelSentence(f), waiting: w.n as number };
}

/** Completed-trade pace against the 20-trade target, from real numbers. */
export function pace(closed: number, open: number, ms: MarketState) {
  const need = Math.max(0, 20 - closed);
  const left = ms.sessionsLeft;
  const perSession = left ? Math.ceil(need / left) : need;
  return { need, left, perSession, open, done: need === 0 };
}

export function marketStrip(ms: MarketState) {
  const IST = (d: Date) => d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
  const span = (ms_: number) => { const m = Math.max(0, Math.round(ms_ / 60000)); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };
  const open = ms.marketOpen;
  const reportAt = new Date(ms.nextOpen.getTime() - 30 * 60_000);
  return {
    open,
    status: open ? `open, closes in ${span(ms.closeAt!.getTime() - ms.now.getTime())} (${IST(ms.closeAt!)} IST)` : `closed, opens in ${span(ms.nextOpen.getTime() - ms.now.getTime())} (${IST(ms.nextOpen)} IST)`,
    report: ms.pilotOver ? "Final summary sent after the last close" : `${IST(reportAt)} IST, before the next open`,
    sessionsLeft: ms.sessionsLeft,
    pilotOver: ms.pilotOver,
  };
}

/** Sources the system has read lately, with their trust (×100) and the latest change and its reason. */
export async function trustBoard() {
  const seen = await sql()`select source_key, count(*)::int as n from news_events where symbol is not null and first_seen_at > now() - interval '5 days' group by 1 order by 2 desc limit 8`;
  const rows = await sql()`select * from source_trust`;
  const changes = await sql()`select distinct on (source_key) source_key, old_trust, new_trust, why, created_at from trust_changes order by source_key, id desc`;
  const keys = [...new Set([...rows.map((r) => r.source_key as string), ...seen.map((r) => r.source_key as string)])];
  return keys.map((k) => {
    const r = rows.find((x) => x.source_key === k);
    const c = changes.find((x) => x.source_key === k);
    return {
      source: k, items: seen.find((x) => x.source_key === k)?.n ?? 0,
      trust: Math.round((r ? Number(r.trust) : DEFAULT_TRUST[k] ?? 0.8) * 100),
      trades: r ? Number(r.trades) : 0, wins: r ? Number(r.wins) : 0,
      change: c ? { from: Math.round(Number(c.old_trust) * 100), to: Math.round(Number(c.new_trust) * 100), why: c.why as string, at: c.created_at } : null,
    };
  }).sort((a, b) => b.trust - a.trust);
}
export async function trustScores() {
  return sql()`select * from source_trust order by trust desc`;
}
export async function trustHistory() {
  return sql()`select * from trust_changes order by id desc limit 30`;
}
export async function ruleHistory() {
  return sql()`select version, change_summary, changed_by, created_at, config from config_versions order by version desc limit 20`;
}
/** Karthik's verified emails in full; everything else only as counts (no addresses). */
export async function inboxSummary() {
  const karthik = await sql()`select message_id, subject, received_at, classification, action_taken, understood, rules_before, rules_after, diff, reply_text, reply_sent, body_excerpt
    from emails where authenticated order by received_at desc limit 15`;
  const [o] = await sql()`select count(*) filter (where not authenticated and lower(from_addr) = lower(${KARTHIK_EMAIL}))::int as spoofed,
    count(*) filter (where not authenticated and lower(coalesce(from_addr,'')) <> lower(${KARTHIK_EMAIL}))::int as others from emails`;
  return { karthik, spoofed: o.spoofed as number, others: o.others as number };
}
export async function reportsLog() {
  return sql()`select report_date::text as report_date, sent_at, subject, body, recipient, attempts, last_error from reports
    where subject <> 'claimed' or sent_at is not null or last_error is not null order by report_date desc limit 10`;
}
export async function costByDay() {
  return sql()`select day::text as day, sum(cost_usd)::float as usd, count(*)::int as calls from llm_usage group by day order by day desc limit 14`;
}
export async function costSummary(closed: number) {
  const [t] = await sql()`select coalesce(sum(cost_usd),0)::float as total, count(*)::int as calls from llm_usage`;
  const [today] = await sql()`select coalesce(sum(cost_usd),0)::float as usd from llm_usage where day = ${etParts(new Date()).date}`;
  const stages = await sql()`select purpose, sum(cost_usd)::float as usd, count(*)::int as calls from llm_usage group by 1 order by 2 desc`;
  const words: Record<string, string> = { triage: "AI news screen", debate_bull: "debate: case for", debate_bear: "debate: case against", debate_judge: "debate: judge", inbox_parse: "reading Karthik's emails" };
  return {
    total: t.total as number, calls: t.calls as number, today: today.usd as number, cap: Number(process.env.DAILY_LLM_BUDGET_USD || 5),
    perTrade: closed ? (t.total as number) / closed : null,
    stages: stages.map((s) => ({ stage: words[s.purpose as string] || (s.purpose as string), usd: s.usd as number, calls: s.calls as number })),
  };
}
export async function systemStatus() {
  const hb = await kvGet<{ at: string; ok: boolean; summary: string }>("heartbeat");
  const runs = await sql()`select started_at, finished_at, ok, summary, error from runs order by id desc limit 30`;
  const [day] = await sql()`select count(*)::int as n, count(*) filter (where ok = false)::int as bad from runs where started_at > now() - interval '24 hours'`;
  const { version, config } = await currentConfig();
  return { heartbeat: hb, runs, version, config, runs24: day.n as number, errors24: day.bad as number };
}

/** Counts the "Rules respected" badge is based on, checked from broker data, not from our own claims. */
export interface BoardItem { label: string; value: string; level: "ok" | "bad" }

export async function rulesCheck() {
  const issues: string[] = [];
  const [acct, positions, ms, cfgRead] = await Promise.all([
    alpaca.account(), alpaca.positions(), marketState().catch(() => null), alpaca.accountConfig().catch(() => null),
  ]);
  const equity = Number(acct.equity);
  const { config } = await currentConfig();
  if (Number(acct.cash) < 0) issues.push("cash below zero");
  // Judge against the brief's hard caps, with no tolerance (the stored rules can only be tighter).
  const cap = Math.min(config.max_position_pct, ABSOLUTE_LIMITS.maxPositionPctCeiling);
  const holdCap = Math.min(config.max_hold_days, ABSOLUTE_LIMITS.maxHoldDaysCeiling);
  let largest = 0;
  for (const p of positions) {
    const pct = (Number(p.market_value) / equity) * 100;
    largest = Math.max(largest, pct);
    if (Number(p.qty) < 0) issues.push(`${p.symbol} is a short position`);
    if (pct > cap) issues.push(`${p.symbol} is ${pct.toFixed(1)}% of the portfolio, above the ${cap}% cap (the next run trims it)`);
    if (p.asset_class !== "us_equity") issues.push(`${p.symbol} is not a US stock`);
  }
  const unexplained = await sql()`select count(*)::int as n from trades where status in ('open','closed') and (url is null or url = '')`;
  if (unexplained[0].n) issues.push(`${unexplained[0].n} trades without a news link`);
  const open = await sql()`select min(entry_day_index)::int as first from trades where status = 'open' and entry_day_index is not null`;
  const oldestDay = ms && open[0].first != null && ms.todayIndex >= 0 ? ms.todayIndex - open[0].first + 1 : 0;
  if (oldestDay > holdCap) issues.push(`a position is on day ${oldestDay} of ${holdCap}`);
  // History, not just now: every completed trade must have been sold within the hold limit.
  const days = await tradingDays().catch(() => []);
  const closed = await sql()`select symbol, entry_day_index, exit_at from trades where status = 'closed' and entry_day_index is not null and exit_at is not null`;
  const overHeld = days.length ? closed.filter((t) => dayIndex(days, etParts(new Date(t.exit_at)).date) - (t.entry_day_index as number) + 1 > ABSOLUTE_LIMITS.maxHoldDaysCeiling) : [];
  if (overHeld.length) issues.push(`${overHeld.length} completed trade(s) held longer than ${ABSOLUTE_LIMITS.maxHoldDaysCeiling} trading days`);
  // After the final session nothing may be left open.
  if (positions.length && etParts(new Date()).date > PILOT_END) issues.push("positions still open after the final session");
  const done = await sql()`select count(*)::int as n from trades where status = 'closed'`;
  const board: BoardItem[] = [
    { label: "Largest stock", value: `${largest.toFixed(1)}% of the portfolio (cap ${cap}%)`, level: largest > cap ? "bad" : "ok" },
    { label: "Cash", value: Number(acct.cash) >= 0 ? `${Number(acct.cash) >= 0 ? "$" + Math.round(Number(acct.cash)).toLocaleString("en-US") : ""}, never below $0` : "Below $0", level: Number(acct.cash) >= 0 ? "ok" : "bad" },
    { label: "Short positions", value: positions.some((p) => Number(p.qty) < 0) ? "Found" : "None", level: positions.some((p) => Number(p.qty) < 0) ? "bad" : "ok" },
    { label: "Oldest position", value: oldestDay ? `Day ${oldestDay} of at most ${holdCap}` : "None open", level: oldestDay > holdCap ? "bad" : "ok" },
    { label: "Completed trades held too long", value: overHeld.length ? String(overHeld.length) : "None", level: overHeld.length ? "bad" : "ok" },
    { label: "Trades without a news link", value: unexplained[0].n ? String(unexplained[0].n) : "None", level: unexplained[0].n ? "bad" : "ok" },
  ];
  const broker = cfgRead
    ? cfgRead.no_shorting && Number(cfgRead.max_margin_multiplier) === 1
      ? "The paper account itself has borrowing and shorting switched off."
      : `The paper account allows ${cfgRead.max_margin_multiplier}× margin${cfgRead.no_shorting ? "" : " and shorting"}; the system is locked to cash only and never sells what it does not hold.`
    : null;
  return { ok: issues.length === 0, issues, board, broker, completed: done[0].n as number };
}


/** Company news read per hour over the last 24 hours (real counts from the ingest table), oldest first. */
export async function newsFlow() {
  const rows = await sql()`select date_trunc('hour', first_seen_at) as h, count(*)::int as n from news_events
    where symbol is not null and first_seen_at > now() - interval '24 hours' group by 1`;
  const now = new Date(); now.setUTCMinutes(0, 0, 0);
  const out: { label: string; value: number; t: number }[] = [];
  for (let i = 23; i >= 0; i--) {
    const t = now.getTime() - i * 3600_000;
    const r = rows.find((x) => new Date(x.h).getTime() === t);
    out.push({ t, value: r ? (r.n as number) : 0, label: new Date(t).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", hour12: true }).replace(" ", "").toLowerCase() });
  }
  return out;
}

/** Money split (invested by sector, cash) from live broker positions and the sectors recorded at entry. */
export async function exposure(positions: { symbol: string; market_value: string }[], cash: number, equity: number) {
  const sectors = await sql()`select symbol, sector from trades where status in ('open','submitted')`;
  const by = new Map<string, number>();
  for (const p of positions) {
    const sec = (sectors.find((r) => r.symbol === p.symbol)?.sector as string) || "unknown";
    by.set(sec, (by.get(sec) || 0) + Number(p.market_value));
  }
  const invested = [...by.values()].reduce((a, b) => a + b, 0);
  return {
    invested, cash, equity,
    sectors: [...by.entries()].sort((a, b) => b[1] - a[1]).map(([sector, value]) => ({ sector, value, pct: equity ? (value / equity) * 100 : 0 })),
  };
}

/** The status line across the top of every view. */
export function tickerItems(ov: { spyNow: number | null; spyDayPct: number | null }, ms: MarketState, version: number, heartbeatAt?: string) {
  const day = ms.pilotOver ? ms.pilotTotal : Math.max(1, ms.pilotTotal - ms.sessionsLeft + 1);
  const mk = marketStrip(ms);
  const mins = heartbeatAt ? Math.round((Date.now() - new Date(heartbeatAt).getTime()) / 60000) : null;
  return [
    { k: "S&P 500 (SPY)", v: ov.spyNow ? `$${ov.spyNow.toFixed(2)}` : "—", d: ov.spyDayPct },
    { k: "US market", v: mk.open ? "Open" : "Closed", s: mk.status.replace(/^(open|closed), /, "") },
    { k: "Pilot", v: ms.pilotOver ? "Ended" : `Session ${day} of ${ms.pilotTotal}`, s: "14-18 Dec" },
    { k: "Next report", v: mk.report.replace(", before the next open", "") },
    { k: "Rules", v: `v${version}` },
    { k: "Last run", v: mins === null ? "never" : mins < 1 ? "just now" : `${mins} min ago`, ok: mins !== null && mins < 5 },
  ];
}
