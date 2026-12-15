import { sql } from "./db";

export const DEFAULT_TRUST: Record<string, number> = {
  "sec:8-K": 1.0,
  "news:benzinga": 1.0,
  "wire:businesswire": 0.9,
  "wire:globenewswire": 0.85,
  "wire:prnewswire": 0.9,
  "wire:accesswire": 0.7,
};
export const TRUST_MIN = 0.3;
export const TRUST_MAX = 1.5;
export const MIN_TRUST_TO_TRADE = 0.5;

/**
 * Pure update rule. The signal is the trade's return MINUS the S&P 500 (SPY) over the same
 * period, so a rising market does not reward a bad source. tanh keeps one big trade from
 * swinging the score, and the step shrinks as a source builds a track record.
 */
export function nextTrust(old: number, excessReturnPct: number, priorTrades: number): { trust: number; step: number } {
  const lr = 0.08 / Math.sqrt(1 + priorTrades / 4);
  const step = lr * Math.tanh(excessReturnPct / 3);
  const trust = Math.min(TRUST_MAX, Math.max(TRUST_MIN, old + step));
  return { trust: Math.round(trust * 1000) / 1000, step };
}

export async function getTrust(sourceKey: string): Promise<number> {
  const [r] = await sql()`select trust from source_trust where source_key = ${sourceKey}`;
  return r ? (r.trust as number) : DEFAULT_TRUST[sourceKey] ?? 0.8;
}

export async function learnFromTrade(t: { id: string; symbol: string; source_key: string; return_pct: number; spy_return_pct: number }) {
  const [row] = await sql()`select trust, trades from source_trust where source_key = ${t.source_key}`;
  const old = row ? (row.trust as number) : DEFAULT_TRUST[t.source_key] ?? 0.8;
  const prior = row ? (row.trades as number) : 0;
  const excess = t.return_pct - t.spy_return_pct;
  const { trust } = nextTrust(old, excess, prior);
  const why =
    `${t.symbol} returned ${t.return_pct >= 0 ? "+" : ""}${t.return_pct.toFixed(2)}% vs S&P 500 ${t.spy_return_pct >= 0 ? "+" : ""}${t.spy_return_pct.toFixed(2)}% ` +
    `over the same period (excess ${excess >= 0 ? "+" : ""}${excess.toFixed(2)}%), so trust in ${t.source_key} moved ${old.toFixed(2)} → ${trust.toFixed(2)}` +
    (prior < 3 ? " (small step: few trades so far)" : "");
  await sql()`insert into source_trust (source_key, trust, trades, wins) values (${t.source_key}, ${trust}, 1, ${excess > 0 ? 1 : 0})
    on conflict (source_key) do update set trust = ${trust}, trades = source_trust.trades + 1, wins = source_trust.wins + ${excess > 0 ? 1 : 0}, updated_at = now()`;
  await sql()`insert into trust_changes (source_key, trade_id, old_trust, new_trust, why) values (${t.source_key}, ${t.id}, ${old}, ${trust}, ${why})`;
  return why;
}

/** Trust scales position size: a doubted source gets a smaller bet, never a bigger one than the cap. */
export function sizeFor(targetPct: number, trust: number, confidence: number): number {
  const conf = confidence >= 0.75 ? 1 : confidence >= 0.65 ? 0.8 : 0.6;
  return targetPct * Math.min(1, trust) * conf;
}
