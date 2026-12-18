import { z } from "zod";

/**
 * The pilot's rules as data. The risk gate reads ONLY this object.
 * Karthik's emails can change these values (versioned in the DB), but never past the
 * ABSOLUTE_LIMITS below, which encode things no email may change: paper only, no margin,
 * no shorting, no options/crypto, cash never negative.
 */
export const PilotConfigSchema = z.object({
  max_position_pct: z.number().min(0.5).max(10), // hard cap per stock, % of portfolio. Email can tighten it, never raise it past 10 (brief rule 4)
  buy_target_pct: z.number().min(0.25).max(9), // size we aim for (leaves room for drift); never above 9 (brief rule 4)
  max_hold_days: z.number().int().min(1).max(3), // trading days, counting the entry day; never above 3 (brief rule 3)
  cash_reserve_pct: z.number().min(0).max(50), // cash we never spend
  max_sector_pct: z.number().min(1).max(100),
  daily_loss_limit_pct: z.number().min(0.5).max(20), // safety stop: no new buys for the rest of the day after this drop today
  stop_loss_pct: z.number().min(0.5).max(20),
  take_profit_pct: z.number().min(0.5).max(50),
  min_confidence: z.number().min(0).max(1),
  min_price: z.number().min(0).max(1000),
  min_dollar_volume: z.number().min(0), // yesterday's $ volume, liquidity floor
  min_avg_volume: z.number().min(0).default(1_000_000), // 20-day average shares traded a day (whole US market)
  min_score: z.number().min(0.05).max(0.9).default(0.08), // buy score pass mark (scoring.ts)
  max_open_positions: z.number().int().min(0).max(50),
  max_new_trades_per_day: z.number().int().min(0).max(50),
  no_entry_last_minutes: z.number().int().min(0).max(390),
  max_news_age_minutes: z.number().int().min(5).max(1440),
  max_premove_pct: z.number().min(0).max(50), // skip if price already moved this much since the news
  trading_paused: z.boolean(), // pauses NEW buys; exits always run
  sell_everything: z.boolean(), // "sell everything": close every position at the next check and buy nothing until resumed
  last_buy_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), // US (ET) date after which no new buys ("stop buying after Wednesday")
  banned_symbols: z.array(z.string()),
  excluded_sectors: z.array(z.string()),
  allowed_symbols: z.array(z.string()), // empty = any
  custom_instructions: z.array(z.string()), // plain-language rules also given to the judge
});
export type PilotConfig = z.infer<typeof PilotConfigSchema>;

/**
 * Pacing (16 Dec): three US sessions are left for about 20 completed trades, so positions are
 * smaller (about 4.5% each, up to 12 at once), and each is sold by the close of the next trading
 * day at the latest (same-day exits through the stop-loss or take-profit). The quality bar is unchanged.
 */
export const DEFAULT_CONFIG: PilotConfig = {
  max_position_pct: 10,
  buy_target_pct: 9,
  max_hold_days: 3,
  cash_reserve_pct: 5,
  max_sector_pct: 30,
  daily_loss_limit_pct: 5,
  stop_loss_pct: 4,
  take_profit_pct: 6,
  min_confidence: 0.3,
  min_price: 5,
  min_dollar_volume: 0,
  min_avg_volume: 1_000_000,
  min_score: 0.08,
  max_open_positions: 20,
  max_new_trades_per_day: 20,
  no_entry_last_minutes: 30,
  max_news_age_minutes: 1440,
  max_premove_pct: 50,
  trading_paused: false,
  sell_everything: false,
  last_buy_date: null,
  banned_symbols: [],
  excluded_sectors: [],
  allowed_symbols: [],
  custom_instructions: [],
};

/**
 * One fixed list of sectors, so "tech", "Technology" and "information technology" all count
 * toward the same sector cap. Anything the model says that is not recognised becomes "unknown",
 * which is capped like any other sector (fail closed).
 */
export const SECTORS = ["technology", "healthcare", "financials", "energy", "industrials", "consumer", "communication", "materials", "utilities", "realestate"] as const;
const SECTOR_ALIASES: [RegExp, string][] = [
  [/tech|software|semi|it\b|information|computer|internet|cyber|cloud/, "technology"],
  [/health|pharma|bio|medic|drug|hospital|life ?science/, "healthcare"],
  [/financ|bank|insur|fintech|asset|capital market|broker|payment/, "financials"],
  [/energy|oil|gas|petrol|solar|renewable|coal|uranium/, "energy"],
  [/industri|aero|defen[cs]e|transport|airline|logistic|machin|manufactur|construct/, "industrials"],
  [/consum|retail|staple|discretion|food|beverage|apparel|restaurant|auto|leisure|travel|e-?commerce/, "consumer"],
  [/communic|media|telecom|entertain|social|advertis|gaming/, "communication"],
  [/material|chemic|metal|mining|steel|paper|gold|lithium/, "materials"],
  [/utilit|power|electric|water/, "utilities"],
  [/real ?estate|reit|propert|housing/, "realestate"],
];
export function normalizeSector(raw: string | null | undefined): string {
  const s = (raw || "").toLowerCase().trim();
  if ((SECTORS as readonly string[]).includes(s)) return s;
  for (const [re, name] of SECTOR_ALIASES) if (re.test(s)) return name;
  return "unknown";
}

/** Things no email, no news text and no model output can change. */
export const ABSOLUTE_LIMITS = {
  paperOnly: true,
  allowMargin: false,
  allowShorting: false,
  allowOptionsOrCrypto: false,
  maxPositionPctCeiling: 10,
  buyTargetPctCeiling: 9,
  maxHoldDaysCeiling: 3,
} as const;

export function normalizeConfig(raw: unknown, opts: { clamp?: boolean } = {}): PilotConfig {
  const merged: Record<string, unknown> = { ...DEFAULT_CONFIG, ...(raw as object) };
  if (opts.clamp) {
    // Used when reading stored versions: pull any value back inside the current limits rather than fail.
    for (const [k, field] of Object.entries(PilotConfigSchema.shape)) {
      if (!field.safeParse(merged[k]).success) merged[k] = (DEFAULT_CONFIG as Record<string, unknown>)[k];
    }
  }
  const parsed = PilotConfigSchema.parse(merged);
  parsed.banned_symbols = parsed.banned_symbols.map((s) => s.toUpperCase());
  parsed.allowed_symbols = parsed.allowed_symbols.map((s) => s.toUpperCase());
  parsed.excluded_sectors = parsed.excluded_sectors.map((s) => normalizeSector(s));
  // The buy target can never exceed the cap.
  if (parsed.buy_target_pct > parsed.max_position_pct) parsed.buy_target_pct = parsed.max_position_pct * 0.9;
  return parsed;
}

const fmtDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });

/**
 * THE plain-English rules list. Every view, the daily report and the email replies render this,
 * so what people read is always exactly what the risk gate enforces.
 */
export function rulesList(c: PilotConfig): { rule: string; detail?: string }[] {
  const out: { rule: string; detail?: string }[] = [
    { rule: `Each buy is 5% to ${c.buy_target_pct}% of the portfolio, larger for a higher score, and never more than ${c.max_position_pct}% in one stock`, detail: "A stock that drifts above the cap is trimmed back." },
    { rule: `At most ${c.max_open_positions} positions open at once, and at most ${c.max_new_trades_per_day} new trades a day` },
    { rule: `Every position is sold within ${c.max_hold_days} trading ${c.max_hold_days === 1 ? "day" : "days"}, counting the day it was bought`, detail: `Stop-loss ${c.stop_loss_pct}% below the buy price and take-profit ${c.take_profit_pct}% above, any time. Everything is sold before the closing bell on the last day of the pilot.` },
    { rule: `Cash never goes below $0, counting orders still waiting to fill`, detail: `${c.cash_reserve_pct}% is always kept in cash.` },
    { rule: `Safety stop: after a ${c.daily_loss_limit_pct}% fall in one day, no new buys for the rest of that day`, detail: "Sales keep running." },
    { rule: `At most ${c.max_sector_pct}% of the portfolio in one sector` },
    { rule: `Buys only on good company news (earnings, FDA approval, contract win, insider buying, buyback, analyst upgrade, takeover target) that scores at least ${c.min_score}`, detail: `Score = impact × surprise × confidence × source trust × freshness × room to move × trading volume × market mood, +0.10 if another source confirms it. On the last night, while the pilot has fewer than 20 trades, the pass mark steps down to 0.06 an hour after the open and 0.05 four hours before the close, and the last buys are sized to fit the cash left.` },
    { rule: `Only stocks at $${c.min_price} or more that trade at least ${(c.min_avg_volume / 1e6).toLocaleString("en-US")} million shares a day on average`, detail: "Bad news about a stock we hold sells it." },
    { rule: `No borrowing, no short selling, no options or crypto, paper money only`, detail: "Fixed for the pilot; no email can change it." },
  ];
  if (c.sell_everything) out.unshift({ rule: "Sell everything: all positions are being closed and nothing new is bought", detail: "Set by Karthik's email. A reply saying \"resume buying\" lifts it." });
  else if (c.trading_paused) out.unshift({ rule: "New buys are paused", detail: "Open positions are still managed: stop-loss, take-profit and time limit all apply." });
  if (c.last_buy_date) out.push({ rule: `No new buys after ${fmtDate(c.last_buy_date)} (US date)` });
  if (c.banned_symbols.length) out.push({ rule: `Never buys ${c.banned_symbols.join(", ")}` });
  if (c.excluded_sectors.length) out.push({ rule: `Avoids these sectors: ${c.excluded_sectors.join(", ")}` });
  if (c.allowed_symbols.length) out.push({ rule: `Only buys ${c.allowed_symbols.join(", ")}` });
  for (const i of c.custom_instructions) out.push({ rule: `Standing instruction: ${i}` });
  return out;
}
