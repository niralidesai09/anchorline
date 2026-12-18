import { createHash } from "node:crypto";
import { sql } from "./db";
import { etParts } from "./market";

export type Stage = "ingested" | "deduped" | "screened" | "debated" | "risk_gate" | "executed";
export type Outcome = "waiting" | "skipped" | "blocked" | "bought";

/** Short labels used for the "why quiet today" counts, with the plain words shown to people. */
export const CATEGORY_WORDS: Record<string, string> = {
  waiting: "waiting for the market to open",
  duplicate: "duplicate of a story already counted",
  stale: "too old by the time the market could act",
  not_specific: "not a specific company event",
  rumour: "rumour or opinion",
  roundup: "market round-up or price-move recap",
  negative: "bad news for the stock (long-only pilot)",
  low_materiality: "too small to move the stock",
  low_trust: "source not trusted enough yet",
  already_moved: "price had already moved",
  rules: "blocked by a pilot rule",
  capacity: "no room left (position or daily limit)",
  thin_or_cheap: "stock too cheap or too thinly traded",
  judge_skip: "AI judge said skip after the debate",
  low_score: "scored below the pass mark",
  wrong_company: "news about a different company than the US symbol",
  not_buyable: "not one of the seven event types the pilot buys on",
  no_quote: "AI could not quote the article word for word",
  ai_error: "AI unavailable, so no new buys",
  bought: "bought",
};

export interface DecisionInput {
  id: string;
  eventId?: string | null;
  symbol: string | null;
  headline: string;
  url: string;
  sourceKey: string;
  publishedAt: string | Date;
  stage: Stage;
  outcome: Outcome;
  category: keyof typeof CATEGORY_WORDS | string;
  reason: string;
  now?: Date;
  /** The US session this decision belongs to (defaults to today's ET date). */
  sessionDate?: string;
}

/** Insert or move a decision forward. A row never goes back from bought. */
export async function decide(d: DecisionInput) {
  const day = d.sessionDate ?? etParts(d.now ?? new Date()).date;
  await sql()`insert into decisions (id, event_id, symbol, headline, url, source_key, published_at, stage, outcome, category, reason, trading_date)
    values (${d.id}, ${d.eventId ?? d.id}, ${d.symbol}, ${d.headline.slice(0, 400)}, ${d.url}, ${d.sourceKey}, ${new Date(d.publishedAt)}, ${d.stage}, ${d.outcome}, ${d.category}, ${d.reason.slice(0, 400)}, ${day})
    on conflict (id) do update set stage = excluded.stage, outcome = excluded.outcome, category = excluded.category,
      reason = excluded.reason, trading_date = excluded.trading_date, updated_at = now()
    where decisions.outcome <> 'bought'`;
}

export const dupId = (url: string) => `dup:${createHash("sha256").update(url).digest("hex").slice(0, 20)}`;

/** Map a failed risk-gate check name to a funnel category and plain words. */
export function gateCategory(reasons: string[]): { category: string; words: string } {
  const names = reasons.map((r) => r.split(":")[0]);
  const has = (...n: string[]) => names.some((x) => n.includes(x));
  if (has("not_already_moved")) return { category: "already_moved", words: "the price had already moved too far on this news" };
  if (has("fresh_news")) return { category: "stale", words: "the news was too old by the time the market could act" };
  if (has("company_named")) return { category: "wrong_company", words: "the story is about a different company than this US symbol (or a fund)" };
  if (has("min_score")) return { category: "low_score", words: "its buy score was below the pass mark" };
  if (has("min_price", "liquidity")) return { category: "thin_or_cheap", words: "the stock is too cheap or too thinly traded" };
  if (has("open_position_cap", "daily_trade_cap", "cash_never_negative", "qty_positive", "sector_cap")) return { category: "capacity", words: "no room left under the position, sector, cash or daily limits" };
  if (has("market_open", "entry_window")) return { category: "waiting", words: "outside the hours the pilot buys in" };
  return { category: "rules", words: `a pilot rule blocked it (${names.join(", ")})` };
}

/** Funnel counts for one US trading date, or for everything decided since a moment. */
export async function funnel(tradingDate: string | null, since?: Date) {
  const rows = since
    ? await sql()`select category, outcome, count(*)::int as n from decisions where updated_at >= ${since} and outcome <> 'waiting' group by 1, 2`
    : await sql()`select category, outcome, count(*)::int as n from decisions where trading_date = ${tradingDate} and outcome <> 'waiting' group by 1, 2`;
  const total = rows.reduce((s, r) => s + (r.n as number), 0);
  const bought = rows.filter((r) => r.outcome === "bought").reduce((s, r) => s + (r.n as number), 0);
  const byCat = new Map<string, number>();
  for (const r of rows) if (r.outcome !== "bought") byCat.set(r.category as string, (byCat.get(r.category as string) || 0) + (r.n as number));
  const reasons = [...byCat.entries()].sort((a, b) => b[1] - a[1]).map(([category, n]) => ({ category, n, words: CATEGORY_WORDS[category] || category }));
  return { total, bought, reasons };
}

/** One sentence: "31 items reviewed, 0 bought: 18 stale, 9 duplicate, 4 low confidence." */
export function funnelSentence(f: Awaited<ReturnType<typeof funnel>>): string {
  if (!f.total) return "No company news has been reviewed for this session yet.";
  const parts = f.reasons.slice(0, 4).map((r) => `${r.n} ${r.words}`);
  return `${f.total} news ${f.total === 1 ? "item" : "items"} reviewed, ${f.bought} bought${parts.length ? `: ${parts.join(", ")}` : ""}.`;
}
