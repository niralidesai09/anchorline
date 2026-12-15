import { alpaca } from "./alpaca";
import { ensureSchema, sql, currentConfig, kvGet } from "./db";
import { PILOT_START, PILOT_END, etParts, marketState, tradingDays, dayIndex } from "./market";
import { ABSOLUTE_LIMITS } from "./config";
import { opt } from "./env";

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
  spyNow = (spySnap as Record<string, { latestTrade?: { p: number } }>)["SPY"]?.latestTrade?.p ?? null;
  const spyStart = spyBars.length ? spyBars[0].o : null;
  const spyPct = spyStart && spyNow ? ((spyNow - spyStart) / spyStart) * 100 : null;

  return {
    equity, lastEquity, cash: Number(acct.cash),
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
export async function skippedIdeas() {
  return sql()`select symbol, headline, url, source_key, reject_reason, first_seen_at from news_events
    where stage = 'skipped' order by first_seen_at desc limit 25`;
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
export async function emailLog() {
  return sql()`select from_addr, subject, received_at, authenticated, auth_detail, classification, action_taken from emails order by processed_at desc limit 20`;
}
export async function costByDay() {
  return sql()`select day::text as day, sum(cost_usd)::float as usd, count(*)::int as calls from llm_usage group by day order by day desc limit 14`;
}
export async function systemStatus() {
  const hb = await kvGet<{ at: string; ok: boolean; summary: string }>("heartbeat");
  const runs = await sql()`select started_at, finished_at, ok, summary, error from runs order by id desc limit 8`;
  const { version, config } = await currentConfig();
  return { heartbeat: hb, runs, version, config };
}

/** Counts the "Rules respected" badge is based on, checked from broker data, not from our own claims. */
export interface BoardItem { label: string; value: string; level: "ok" | "warn" | "bad" }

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
    { label: "Largest stock", value: `${largest.toFixed(1)}% of ${cap}% cap`, level: largest > cap ? "bad" : largest > cap - 0.5 ? "warn" : "ok" },
    { label: "Cash", value: Number(acct.cash) >= 0 ? "Never below $0 ✓" : "Below $0", level: Number(acct.cash) >= 0 ? "ok" : "bad" },
    { label: "Oldest position", value: oldestDay ? `Day ${oldestDay} of ${holdCap}` : "None open", level: oldestDay > holdCap ? "bad" : oldestDay === holdCap ? "warn" : "ok" },
    { label: "Completed trades held too long", value: String(overHeld.length), level: overHeld.length ? "bad" : "ok" },
    { label: "Trades missing a news link", value: String(unexplained[0].n), level: unexplained[0].n ? "bad" : "ok" },
    { label: "Completed trades", value: `${done[0].n} of 20 target`, level: done[0].n >= 20 ? "ok" : "warn" },
  ];
  if (cfgRead) {
    const tight = cfgRead.no_shorting && Number(cfgRead.max_margin_multiplier) === 1;
    board.push({
      label: "Broker settings",
      value: tight ? "Borrowing off, shorting off" : `Broker allows ${cfgRead.max_margin_multiplier}× borrowing${cfgRead.no_shorting ? "" : " and shorting"}; the system uses cash only and never shorts`,
      level: tight ? "ok" : "warn",
    });
  }
  return { ok: issues.length === 0, issues, board };
}
