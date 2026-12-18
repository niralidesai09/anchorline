/**
 * THE BUY SCORE (from 18 Dec). Pure code, no I/O: the AI only supplies its reading of the story
 * (event type, confidence, impact and surprise estimates); market factors come from broker data.
 *
 *   score = impact × surprise × confidence × source trust × freshness × room to move
 *           × market confirmation × market regime  (+0.10 if another source confirms it)
 *
 * Because the factors multiply, one weak factor pulls the whole score down.
 */

export const BUYABLE_EVENTS = ["earnings", "fda_approval", "contract_win", "insider_buying", "buyback", "analyst_upgrade", "acquisition_target"] as const;
export type EventType = (typeof BUYABLE_EVENTS)[number] | "bad_news" | "macro" | "other";

/** Starting impact by event type. The AI's own impact estimate is averaged with these. */
export const BASE_IMPACT: Record<(typeof BUYABLE_EVENTS)[number], number> = {
  earnings: 0.9,
  fda_approval: 0.9,
  contract_win: 0.7,
  insider_buying: 0.6,
  buyback: 0.5,
  analyst_upgrade: 0.4,
  acquisition_target: 0.2,
};

export const EVENT_WORDS: Record<string, string> = {
  earnings: "earnings", fda_approval: "FDA approval / trial success", contract_win: "contract win", insider_buying: "insider buying",
  buyback: "buyback", analyst_upgrade: "analyst upgrade", acquisition_target: "acquisition target", bad_news: "bad news", macro: "economy-wide news", other: "other",
};

export const CORROBORATION_BONUS = 0.1;
export const SCORE_FOR_MAX_SIZE = 0.8;
export const MIN_SIZE_PCT = 5;
export const TRADE_TARGET = 20;
export const CATCH_UP_FLOOR = 0.05;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const lerp = (x: number, x0: number, x1: number, y0: number, y1: number) => y0 + ((clamp(x, Math.min(x0, x1), Math.max(x0, x1)) - x0) / (x1 - x0)) * (y1 - y0);
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * An "FDA approval / trial success" label is kept only for a US FDA approval, clearance or
 * authorisation, or a successful Phase 3 / pivotal trial. Phase 1-2 data, filings, PDUFA dates,
 * designations and non-US approvals become "other" (never bought).
 */
export function checkFdaLabel(text: string): boolean {
  const t = text.toLowerCase();
  const fda = /\bfda\b[^.]{0,80}\b(approv|clear|authori[sz])/.test(t) || /\b(approv|clear|authori[sz])[a-z]*\b[^.]{0,60}\bfda\b/.test(t);
  const phase3 = /(phase (3|iii)|pivotal)[^.]{0,120}\b(met|meets|achiev|success|positive|statistically significant)/.test(t);
  const notYet = /\bapprov[a-z]* (for|of|to (begin|start|initiate))[^.]{0,40}\b(trial|study|ind)\b/.test(t) || /\b(pdufa|accept(ed|s)? (for|the) (filing|review)|submit|breakthrough|fast track|orphan)/.test(t) && !fda;
  return (fda || phase3) && !notYet;
}

/** "Acquisition target" needs words saying this company is being bought, not that it is buying. */
export function checkTargetLabel(text: string): boolean {
  return /(to be acquired|acquired by|agree[sd]? to be (bought|acquired)|acquisition by|buyout|take[- ]private|takeover (offer|bid)|tender offer|offer to (buy|acquire) (all|the company)|definitive (merger|agreement) (with|to be)|to be bought|receives? [^.]{0,40}(offer|bid|proposal))/i.test(text);
}

/** Map the AI's raw reading to the event type that is scored (applies the code checks). */
export function finalEventType(ai: { event_type: string; direction: string }, text: string): EventType {
  if (ai.direction === "down") return "bad_news";
  const t = ai.event_type as EventType;
  if (t === "fda_approval" && !checkFdaLabel(text)) return "other";
  if (t === "acquisition_target" && !checkTargetLabel(text)) return "other";
  return (BUYABLE_EVENTS as readonly string[]).includes(t) || t === "macro" || t === "bad_news" ? t : "other";
}

export interface ScoreInput {
  eventType: EventType;
  direction: string; // "up" | "down" | "unclear"
  aiConfidence: number; // 0..1, how clear and checkable the news is
  aiImpact: number; // 0..1
  aiSurprise: number; // 0..1
  statedAmountUsd: number; // 0 if none
  marketCapUsd: number; // 0 if unknown
  isRumor: boolean;
  isAnalyst: boolean;
  sourceTrust: number; // learned trust of the source (0.3..1.5)
  hoursOpenSinceNews: number; // market-open hours since the news
  hoursClosedSinceNews: number; // market-closed hours since the news (count 10%)
  movePctSinceNews: number; // % move since the news (positive = up)
  rvol: number | null; // today's volume vs normal for this time of day; null = unknown
  spyDayPct: number; // S&P 500 (SPY) change today
}
export interface Factors {
  impact: number; surprise: number; confidence: number; sourceTrust: number; freshness: number;
  roomToMove: number; marketConfirmation: number; marketRegime: number; bonus: number;
}

export function sizeFactor(statedAmountUsd: number, marketCapUsd: number): number {
  if (statedAmountUsd > 0 && marketCapUsd > 0) return clamp((statedAmountUsd / marketCapUsd) * 20, 0.3, 1);
  if (marketCapUsd <= 0) return 0.9;
  if (marketCapUsd < 10e9) return 1;
  if (marketCapUsd <= 200e9) return 0.8;
  return 0.6;
}

export function computeScore(i: ScoreInput, corroborated: boolean): { score: number; factors: Factors } {
  const buyable = i.direction === "up" && (BUYABLE_EVENTS as readonly string[]).includes(i.eventType);
  const base = buyable ? BASE_IMPACT[i.eventType as (typeof BUYABLE_EVENTS)[number]] : 0;
  const impact = clamp(((base + clamp(i.aiImpact, 0, 1)) / 2) * sizeFactor(i.statedAmountUsd, i.marketCapUsd), 0, 1);
  const surprise = clamp(i.aiSurprise, 0.3, 1);
  // No analyst estimates are available to check an earnings surprise, so earnings confidence is capped at 0.6.
  const confidence = clamp(i.eventType === "earnings" ? Math.min(i.aiConfidence, 0.6) : i.aiConfidence, 0.3, 1);
  const sourceTrust = clamp(i.isRumor ? Math.min(i.sourceTrust, 0.3) : i.isAnalyst ? Math.min(i.sourceTrust, 0.5) : i.sourceTrust, 0.2, 1.5);
  const hours = Math.max(0, i.hoursOpenSinceNews) + 0.1 * Math.max(0, i.hoursClosedSinceNews);
  const freshness = Math.exp(-hours / 6);
  const roomToMove = i.movePctSinceNews <= 2 ? 1 : lerp(i.movePctSinceNews, 2, 8, 1, 0.3);
  const marketConfirmation = i.movePctSinceNews < -1 ? 0.3 : i.rvol == null ? 0.75 : lerp(i.rvol, 1, 3, 0.5, 1);
  const marketRegime = i.spyDayPct > -0.5 ? 1 : i.spyDayPct > -1.5 ? 0.8 : 0.5;
  const product = buyable ? impact * surprise * confidence * sourceTrust * freshness * roomToMove * marketConfirmation * marketRegime : 0;
  const bonus = product > 0 && corroborated ? CORROBORATION_BONUS : 0;
  return {
    score: r3(product + bonus),
    factors: { impact: r3(impact), surprise: r3(surprise), confidence: r3(confidence), sourceTrust: r3(sourceTrust), freshness: r3(freshness), roomToMove: r3(roomToMove), marketConfirmation: r3(marketConfirmation), marketRegime: r3(marketRegime), bonus },
  };
}

/**
 * The pass mark. Normally the configured minimum (0.08). Only on the final session, and only while
 * the pilot has fewer than 20 trades, it steps down: 0.06 from one hour after the open, 0.05 in the
 * last 4 hours (changed 18 Dec 9:20 pm IST, so the last buys are in with time to be sold before the close).
 * It never goes below 0.05.
 */
export function passMark(min: number, ctx: { isFinalSession: boolean; minutesToClose: number; tradesSoFar: number }): { mark: number; catchUp: boolean } {
  if (!ctx.isFinalSession || ctx.tradesSoFar >= TRADE_TARGET) return { mark: min, catchUp: false };
  const step = ctx.minutesToClose <= 240 ? 0.03 : ctx.minutesToClose <= 330 ? 0.02 : 0;
  const mark = Math.round(Math.max(Math.min(min, CATCH_UP_FLOOR), min - step) * 1000) / 1000;
  if (mark < min) return { mark, catchUp: true };
  return { mark: min, catchUp: false };
}

/**
 * Final night, still short of 20 trades: never let one buy use the cash the remaining buys need.
 * Size = the smaller of the score's size and (free cash % ÷ buys still needed), at least 1%.
 */
export function catchUpSize(scoreSizePct: number, freeCashPct: number, buysStillNeeded: number): number {
  if (buysStillNeeded <= 0) return scoreSizePct;
  return Math.round(Math.min(scoreSizePct, Math.max(1, freeCashPct / buysStillNeeded)) * 1000) / 1000;
}

/** Size grows with the score: 5% at the pass mark, rising in a straight line to 9% at 0.8. */
export function sizeFromScore(score: number, mark: number, maxPct: number): number {
  if (score < mark) return 0;
  const top = Math.max(MIN_SIZE_PCT, maxPct);
  return r3(clamp(MIN_SIZE_PCT + (top - MIN_SIZE_PCT) * ((score - mark) / Math.max(0.01, SCORE_FOR_MAX_SIZE - mark)), MIN_SIZE_PCT, top));
}

export function factorLine(f: Factors, score: number): string {
  return `impact ${f.impact} × surprise ${f.surprise} × confidence ${f.confidence} × source trust ${f.sourceTrust} × freshness ${f.freshness} × room to move ${f.roomToMove} × market confirmation ${f.marketConfirmation} × market regime ${f.marketRegime}` +
    (f.bonus ? ` + ${f.bonus} confirmed by another source` : "") + ` = ${score}`;
}

const FUND = /\b(etf|etn|fund|ishares|spdr|proshares|direxion|vanguard|invesco qqq|index|trust units|closed[- ]end)\b/i;
const NAME_NOISE = new Set(["the", "inc", "corp", "corporation", "co", "company", "ltd", "limited", "plc", "holdings", "holding", "group", "class", "common", "stock", "shares",
  "ordinary", "american", "depositary", "depository", "ads", "adr", "sa", "nv", "ag", "se", "n.v.", "s.a.", "de", "cv", "lp", "llc", "new", "a", "b"]);
const plain = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * Code check, independent of the AI: the broker's name for the symbol must appear in the story
 * (its first real word), and funds/ETFs are never bought. Catches news tagged with the wrong US ticker.
 */
export function companyNamed(assetName: string, text: string): boolean {
  if (!assetName || FUND.test(assetName)) return false;
  const words = plain(assetName).replace(/[^a-z0-9& .-]/g, " ").split(/\s+/).map((w) => w.replace(/\.(com|inc|co)$/, "").replace(/[.,]+$/, "")).filter((w) => w.length >= 2 && !NAME_NOISE.has(w));
  if (!words.length) return false;
  const hit = (w: string) => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(plain(text));
  // The first real word; if it is short (e.g. "Walt" in The Walt Disney Company), the second word also counts.
  return hit(words[0]) || (words[0].length <= 4 && !!words[1] && words[1].length >= 4 && hit(words[1]));
}
