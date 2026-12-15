import { z } from "zod";

/**
 * The pilot's rules as data. The risk gate reads ONLY this object.
 * Karthik's emails can change these values (versioned in the DB), but never past the
 * ABSOLUTE_LIMITS below, which encode things no email may change: paper only, no margin,
 * no shorting, no options/crypto, cash never negative.
 */
export const PilotConfigSchema = z.object({
  max_position_pct: z.number().min(0.5).max(25), // hard cap per stock, % of portfolio
  buy_target_pct: z.number().min(0.25).max(25), // size we aim for (leaves room for drift)
  max_hold_days: z.number().int().min(1).max(10), // trading days, counting the entry day
  cash_reserve_pct: z.number().min(0).max(50), // cash we never spend
  max_sector_pct: z.number().min(1).max(100),
  daily_loss_limit_pct: z.number().min(0.5).max(20), // no new buys after this drop today
  max_drawdown_pct: z.number().min(1).max(20), // kill criterion: no new buys for the rest of the pilot after this drop from the start
  stop_loss_pct: z.number().min(0.5).max(20),
  take_profit_pct: z.number().min(0.5).max(50),
  min_confidence: z.number().min(0).max(1),
  min_price: z.number().min(0).max(1000),
  min_dollar_volume: z.number().min(0), // yesterday's $ volume, liquidity floor
  max_open_positions: z.number().int().min(0).max(50),
  max_new_trades_per_day: z.number().int().min(0).max(50),
  no_entry_last_minutes: z.number().int().min(0).max(390),
  max_news_age_minutes: z.number().int().min(5).max(1440),
  max_premove_pct: z.number().min(0).max(50), // skip if price already moved this much since the news
  trading_paused: z.boolean(), // pauses NEW buys; exits always run
  banned_symbols: z.array(z.string()),
  excluded_sectors: z.array(z.string()),
  allowed_symbols: z.array(z.string()), // empty = any
  custom_instructions: z.array(z.string()), // plain-language rules also given to the judge
});
export type PilotConfig = z.infer<typeof PilotConfigSchema>;

export const DEFAULT_CONFIG: PilotConfig = {
  max_position_pct: 10,
  buy_target_pct: 9,
  max_hold_days: 3,
  cash_reserve_pct: 2,
  max_sector_pct: 30,
  daily_loss_limit_pct: 3,
  max_drawdown_pct: 8,
  stop_loss_pct: 3,
  take_profit_pct: 6,
  min_confidence: 0.6,
  min_price: 5,
  min_dollar_volume: 20_000_000,
  max_open_positions: 10,
  max_new_trades_per_day: 8,
  no_entry_last_minutes: 30,
  max_news_age_minutes: 120,
  max_premove_pct: 5,
  trading_paused: false,
  banned_symbols: [],
  excluded_sectors: [],
  allowed_symbols: [],
  custom_instructions: [],
};

/** Things no email, no news text and no model output can change. */
export const ABSOLUTE_LIMITS = {
  paperOnly: true,
  allowMargin: false,
  allowShorting: false,
  allowOptionsOrCrypto: false,
  maxPositionPctCeiling: 25,
} as const;

export function normalizeConfig(raw: unknown): PilotConfig {
  const merged = { ...DEFAULT_CONFIG, ...(raw as object) };
  const parsed = PilotConfigSchema.parse(merged);
  parsed.banned_symbols = parsed.banned_symbols.map((s) => s.toUpperCase());
  parsed.allowed_symbols = parsed.allowed_symbols.map((s) => s.toUpperCase());
  parsed.excluded_sectors = parsed.excluded_sectors.map((s) => s.toLowerCase());
  // The buy target can never exceed the cap.
  if (parsed.buy_target_pct > parsed.max_position_pct) parsed.buy_target_pct = parsed.max_position_pct * 0.9;
  return parsed;
}
