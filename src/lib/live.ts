/* Live data for the dashboards and the public home page. Everything comes from the broker and the database as it
   is now: nothing is estimated or invented. The public pulse carries counts and the market only, never money. */
import { alpaca } from "./alpaca";
import { sql, kvGet, currentConfig } from "./db";
import { marketState } from "./market";
import { START_EQUITY } from "./dashboard";

export interface LiveHolding {
  symbol: string; qty: number; avg: number; price: number; value: number; weight: number;
  pl: number; plPct: number; dayPct: number | null; stop: number | null; target: number | null;
  day: number | null; maxDays: number; why: string | null; tradeId: number | null;
}
export interface FeedItem { at: string; kind: "bought" | "sold" | "skipped" | "blocked" | "email" | "report"; symbol?: string; text: string }

export interface LiveBook {
  at: string; marketOpen: boolean; nextOpen: string; closeAt: string | null;
  equity: number; cash: number; dayChange: number; dayPct: number; totalPct: number;
  holdings: LiveHolding[]; feed: FeedItem[]; lastRun: string | null;
}

/** Holdings with today's move, stop and target, plus a merged activity feed. Signed-in views only. */
export async function liveBook(): Promise<LiveBook> {
  const [acct, positions, ms, { config }, open, hb] = await Promise.all([
    alpaca.account(), alpaca.positions(), marketState(), currentConfig(),
    sql()`select id, symbol, stop_price, take_profit_price, entry_day_index, reason from trades where status in ('open','submitted')`,
    kvGet<{ at: string }>("heartbeat"),
  ]);
  const snaps = positions.length ? await alpaca.snapshots(positions.map((p) => p.symbol)).catch(() => ({})) : {};
  const equity = Number(acct.equity);
  const last = Number(acct.last_equity);
  const holdings: LiveHolding[] = positions.map((p) => {
    const t = open.find((o) => o.symbol === p.symbol);
    const s = (snaps as Record<string, { latestTrade?: { p: number }; prevDailyBar?: { c: number } }>)[p.symbol];
    const price = s?.latestTrade?.p ?? Number(p.current_price);
    const prev = s?.prevDailyBar?.c;
    const qty = Number(p.qty);
    const avg = Number(p.avg_entry_price);
    const value = qty * price;
    const day = t?.entry_day_index != null && ms.todayIndex >= 0 ? ms.todayIndex - Number(t.entry_day_index) + 1 : null;
    return {
      symbol: p.symbol, qty, avg, price, value, weight: equity ? (value / equity) * 100 : 0,
      pl: (price - avg) * qty, plPct: avg ? ((price - avg) / avg) * 100 : 0, dayPct: prev ? ((price - prev) / prev) * 100 : null,
      stop: t?.stop_price != null ? Number(t.stop_price) : null, target: t?.take_profit_price != null ? Number(t.take_profit_price) : null,
      day, maxDays: config.max_hold_days, why: (t?.reason as string) ?? null, tradeId: (t?.id as number) ?? null,
    };
  }).sort((a, b) => b.value - a.value);
  return {
    at: new Date().toISOString(), marketOpen: ms.marketOpen, nextOpen: ms.nextOpen.toISOString(), closeAt: ms.closeAt?.toISOString() ?? null,
    equity, cash: Number(acct.cash), dayChange: equity - last, dayPct: last ? ((equity - last) / last) * 100 : 0,
    totalPct: ((equity - START_EQUITY) / START_EQUITY) * 100, holdings, feed: await activity(14), lastRun: hb?.at ?? null,
  };
}

/** What the system did, newest first: buys, sales, screened news, Karthik's emails and reports. No other sender is named. */
export async function activity(limit = 14): Promise<FeedItem[]> {
  const [dec, buys, sells, mails, reps] = await Promise.all([
    sql()`select updated_at as at, symbol, outcome, reason from decisions where outcome in ('skipped','blocked') order by updated_at desc limit ${limit}`,
    sql()`select entry_at as at, symbol, qty, entry_price from trades where entry_at is not null order by entry_at desc limit ${limit}`,
    sql()`select exit_at as at, symbol, exit_reason, return_pct from trades where status = 'closed' and exit_at is not null order by exit_at desc limit ${limit}`,
    sql()`select processed_at as at, classification from emails order by processed_at desc limit ${limit}`,
    sql()`select sent_at as at, report_date from reports where sent_at is not null order by sent_at desc limit 5`,
  ]);
  const MAIL: Record<string, string> = {
    rule_change: "Email from Karthik: rules changed", ambiguous: "Email from Karthik: asked him to clarify", rejected: "Email from Karthik: refused (would loosen a hard limit)",
    no_change: "Email from Karthik: answered, no rule changed", unreadable: "Email from Karthik: asked him to resend", stale: "Email from Karthik: too old to act on",
    ignored_untrusted: "Email ignored: not from the allowed sender",
  };
  const items: FeedItem[] = [
    ...dec.map((d) => ({ at: iso(d.at), kind: d.outcome as "skipped" | "blocked", symbol: d.symbol as string, text: d.reason as string })),
    ...buys.map((b) => ({ at: iso(b.at), kind: "bought" as const, symbol: b.symbol as string, text: `Bought ${b.qty} shares at $${Number(b.entry_price).toFixed(2)}` })),
    ...sells.map((s) => ({ at: iso(s.at), kind: "sold" as const, symbol: s.symbol as string, text: `Sold (${s.exit_reason}), ${Number(s.return_pct) >= 0 ? "+" : "−"}${Math.abs(Number(s.return_pct)).toFixed(2)}%` })),
    ...mails.map((m) => ({ at: iso(m.at), kind: "email" as const, text: MAIL[m.classification as string] || "Email handled" })),
    ...reps.map((r) => ({ at: iso(r.at), kind: "report" as const, text: r.report_date === "2099-01-01" ? "Final summary emailed to Karthik" : `Pre-open report emailed for the ${r.report_date} session` })),
  ];
  return items.filter((i) => i.at).sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

export interface Pulse {
  at: string; marketOpen: boolean; nextOpen: string; closeAt: string | null; sessionDate: string;
  session: number; sessions: number; pilotOver: boolean; spy: number | null; spyDayPct: number | null;
  rulesVersion: number; lastRun: string | null; runs24: number; errors24: number;
  news24: number; screened: number; bought: number; openPositions: number; completed: number;
}

/** Public: the market, the system's heartbeat and counts. No balance, no position size, no address. */
export async function pulse(): Promise<Pulse> {
  const ms = await marketState();
  const [{ version }, hb, [runs], [news], [dec], [tr], spySnap] = await Promise.all([
    currentConfig(), kvGet<{ at: string }>("heartbeat"),
    sql()`select count(*)::int n, count(*) filter (where ok = false)::int bad from runs where started_at > now() - interval '24 hours'`,
    sql()`select count(*)::int n from news_events where symbol is not null and first_seen_at > now() - interval '24 hours'`,
    sql()`select count(*) filter (where outcome <> 'waiting')::int screened, count(*) filter (where outcome = 'bought')::int bought from decisions where trading_date = ${ms.sessionDate}`,
    sql()`select count(*) filter (where status in ('open','submitted'))::int open, count(*) filter (where status = 'closed')::int closed from trades`,
    alpaca.snapshots(["SPY"]).catch(() => ({})),
  ]);
  const s = (spySnap as Record<string, { latestTrade?: { p: number }; prevDailyBar?: { c: number } }>)["SPY"];
  const spy = s?.latestTrade?.p ?? null;
  const prev = s?.prevDailyBar?.c ?? null;
  return {
    at: new Date().toISOString(), marketOpen: ms.marketOpen, nextOpen: ms.nextOpen.toISOString(), closeAt: ms.closeAt?.toISOString() ?? null,
    sessionDate: ms.sessionDate, session: ms.pilotOver ? ms.pilotTotal : Math.max(1, ms.pilotTotal - ms.sessionsLeft + 1), sessions: ms.pilotTotal,
    pilotOver: ms.pilotOver, spy, spyDayPct: spy && prev ? ((spy - prev) / prev) * 100 : null,
    rulesVersion: version, lastRun: hb?.at ?? null, runs24: runs.n, errors24: runs.bad,
    news24: news.n, screened: dec.screened, bought: dec.bought, openPositions: tr.open, completed: tr.closed,
  };
}

const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : "");
