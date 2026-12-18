/**
 * THE RISK GATE. Plain, deterministic code. No model output reaches an order without
 * passing through evaluateBuy(); no exit is skipped by planExits(). The executor
 * (executor.ts) is the only module that talks to Alpaca's order endpoints, and it only
 * accepts objects produced here.
 */
import { ABSOLUTE_LIMITS, type PilotConfig } from "./config";

/** Brief rules 3 and 4, applied in code even if a stored rule version somehow says otherwise. */
const capPct = (c: PilotConfig) => Math.min(c.max_position_pct, ABSOLUTE_LIMITS.maxPositionPctCeiling);
const targetCapPct = (c: PilotConfig) => Math.min(c.buy_target_pct, ABSOLUTE_LIMITS.buyTargetPctCeiling);
const holdDays = (c: PilotConfig) => Math.min(c.max_hold_days, ABSOLUTE_LIMITS.maxHoldDaysCeiling);

export interface AccountSnapshot {
  equity: number; // total portfolio value
  cash: number; // settled + unsettled cash (NOT margin buying power)
  lastEquity: number; // equity at previous close, for the daily loss limit
}
export interface PositionSnapshot {
  symbol: string;
  qty: number;
  marketValue: number;
  currentPrice: number;
  sector?: string | null;
}
export interface OpenOrderSnapshot {
  symbol: string;
  side: "buy" | "sell";
  qty: number;
  estPrice: number; // limit price, or last price for market orders
  isExitLeg?: boolean; // take-profit/stop legs of a bracket
}
export interface BuyProposal {
  eventId: string;
  symbol: string;
  price: number; // latest trade/ask
  sector: string | null;
  newsUrl: string;
  newsPublishedAt: string; // ISO
  confidence: number; // 0..1 from the judge
  sizePct: number; // desired % of portfolio (already trust-adjusted)
  assetClass: string; // must be us_equity
  tradable: boolean;
  prevDayDollarVolume: number;
  /** 20-day average shares traded a day, whole US market. */
  avgDailyVolume: number;
  /** True when the broker's company name for the symbol appears in the story (scoring.companyNamed). */
  companyNamed?: boolean;
  /** Buy score (scoring.ts) and the pass mark in force. Omitted only by old callers and tests. */
  score?: number;
  passMark?: number;
  premovePct: number; // % move since the news came out (positive = already up)
}
export interface GateContext {
  now: Date;
  marketOpen: boolean;
  minutesSinceOpen: number;
  minutesToClose: number;
  isFinalSession: boolean;
  newTradesToday: number;
  alreadyTradedEventIds: Set<string>;
  /** Portfolio value when the pilot started (default $100,000). Shown in reports; no rule uses it. */
  startEquity?: number;
  /** Today's US (ET) date, for "no new buys after <date>". */
  etDate?: string;
  /** True when the operator has set TRADING_HALT=true. */
  emergencyBrake?: boolean;
}
export interface BuyDecision {
  ok: boolean;
  qty: number;
  estCost: number;
  stopPrice: number;
  takeProfitPrice: number;
  reasons: string[]; // why rejected, or notes on sizing
  checks: { name: string; pass: boolean; detail: string }[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const SLIPPAGE = 0.01; // budget 1% above the quote when checking cash

export function pendingBuyNotional(orders: OpenOrderSnapshot[]): number {
  return orders
    .filter((o) => o.side === "buy")
    .reduce((s, o) => s + o.qty * o.estPrice * (1 + SLIPPAGE), 0);
}

export function availableCash(acct: AccountSnapshot, orders: OpenOrderSnapshot[], cfg: PilotConfig): number {
  const reserve = (cfg.cash_reserve_pct / 100) * acct.equity;
  return acct.cash - pendingBuyNotional(orders) - reserve;
}

export function evaluateBuy(
  p: BuyProposal,
  acct: AccountSnapshot,
  positions: PositionSnapshot[],
  orders: OpenOrderSnapshot[],
  cfg: PilotConfig,
  ctx: GateContext,
): BuyDecision {
  const checks: BuyDecision["checks"] = [];
  const add = (name: string, pass: boolean, detail: string) => checks.push({ name, pass, detail });
  const sym = p.symbol.toUpperCase();

  // --- Rule 2: a specific news event with a working-looking link
  add("news_link", /^https?:\/\/\S+\.\S+/.test(p.newsUrl) && !!p.eventId, `event ${p.eventId} ${p.newsUrl}`);
  add("event_not_reused", !ctx.alreadyTradedEventIds.has(p.eventId), "each news event opens at most one trade");

  // --- Instrument limits: US stocks only, no options/crypto
  add("us_equity_only", p.assetClass === "us_equity" && p.tradable, `asset class ${p.assetClass}, tradable ${p.tradable}`);
  if (p.companyNamed !== undefined) add("company_named", p.companyNamed, "the story names the company behind this US symbol, and it is not a fund");
  add("symbol_shape", /^[A-Z]{1,5}(\.[A-Z])?$/.test(sym), `symbol ${sym}`);
  add("not_banned", !cfg.banned_symbols.includes(sym), "symbol is not on the banned list");
  add("allowed_list", cfg.allowed_symbols.length === 0 || cfg.allowed_symbols.includes(sym), "symbol allowed");
  add("sector_not_excluded", !(p.sector && cfg.excluded_sectors.includes(p.sector.toLowerCase())), `sector ${p.sector}`);

  // --- Quality filters
  add("min_price", p.price >= cfg.min_price, `price $${p.price} vs min $${cfg.min_price}`);
  add("liquidity", p.prevDayDollarVolume >= cfg.min_dollar_volume && p.avgDailyVolume >= cfg.min_avg_volume,
    `average ${Math.round(p.avgDailyVolume).toLocaleString("en-US")} shares a day (min ${cfg.min_avg_volume.toLocaleString("en-US")}), $ volume ${Math.round(p.prevDayDollarVolume)}`);
  if (p.score !== undefined) add("min_score", p.score >= (p.passMark ?? cfg.min_score) && (p.passMark ?? cfg.min_score) >= 0.05, `score ${p.score} vs pass mark ${p.passMark ?? cfg.min_score}`);
  add("confidence", p.confidence >= cfg.min_confidence, `confidence ${p.confidence} vs min ${cfg.min_confidence}`);
  add("not_already_moved", p.premovePct <= cfg.max_premove_pct, `moved ${p.premovePct.toFixed(2)}% since news`);
  const ageMin = (ctx.now.getTime() - new Date(p.newsPublishedAt).getTime()) / 60000;
  add("fresh_news", ageMin >= -5 && ageMin <= cfg.max_news_age_minutes, `news age ${Math.round(ageMin)} min`);

  // --- Timing and pacing
  add("not_paused", !cfg.trading_paused && !cfg.sell_everything, cfg.sell_everything ? "sell-everything is in force" : "new buys are not paused");
  add("buy_date_allowed", !cfg.last_buy_date || !ctx.etDate || ctx.etDate <= cfg.last_buy_date, `today ${ctx.etDate ?? "?"}, last buy date ${cfg.last_buy_date ?? "none"}`);
  add("market_open", ctx.marketOpen && ctx.minutesSinceOpen >= 10, `open=${ctx.marketOpen}, ${ctx.minutesSinceOpen} min since open`);
  const lastEntry = ctx.isFinalSession ? Math.max(cfg.no_entry_last_minutes, 60) : cfg.no_entry_last_minutes;
  add("entry_window", ctx.minutesToClose >= lastEntry, `${ctx.minutesToClose} min to close (need ${lastEntry})`);
  add("daily_trade_cap", ctx.newTradesToday < cfg.max_new_trades_per_day, `${ctx.newTradesToday} new trades today`);
  add("open_position_cap", positions.length + orders.filter((o) => o.side === "buy").length < cfg.max_open_positions, "room for another position");

  // --- Daily loss limit
  const dayPct = acct.lastEquity > 0 ? ((acct.equity - acct.lastEquity) / acct.lastEquity) * 100 : 0;
  add("daily_loss_limit", dayPct > -cfg.daily_loss_limit_pct, `today ${dayPct.toFixed(2)}% vs limit -${cfg.daily_loss_limit_pct}%`);

  // --- Emergency brake: an operator env switch that stops all new buys at once (exits keep running).
  add("emergency_brake_off", !ctx.emergencyBrake, "TRADING_HALT is not set");

  // --- One position per symbol (keeps the 10% cap simple and provable)
  const held = positions.some((x) => x.symbol === sym) || orders.some((o) => o.symbol === sym && o.side === "buy");
  add("not_already_held", !held, "no existing position or pending buy in this symbol");

  // --- Sizing: never above buy_target_pct, never above max_position_pct, never more than free cash
  const targetPct = Math.min(p.sizePct, targetCapPct(cfg), capPct(cfg));
  const capByPosition = (capPct(cfg) / 100) * acct.equity;
  const capByTarget = (targetPct / 100) * acct.equity;
  const cash = availableCash(acct, orders, cfg);
  const budget = Math.min(capByTarget, capByPosition * 0.95, cash / (1 + SLIPPAGE));
  const qty = p.price > 0 && budget > 0 ? Math.floor(budget / p.price) : 0;
  const estCost = qty * p.price * (1 + SLIPPAGE);
  add("qty_positive", qty >= 1, `qty ${qty} from budget $${Math.round(budget)}`);
  add("cash_never_negative", estCost <= cash && acct.cash - pendingBuyNotional(orders) - estCost >= 0, `cost $${Math.round(estCost)} vs free cash $${Math.round(cash)}`);
  add("position_cap", qty * p.price <= capByPosition, `value $${Math.round(qty * p.price)} vs cap $${Math.round(capByPosition)}`);

  // --- Sector concentration
  if (p.sector) {
    const sectorNow = positions
      .filter((x) => (x.sector || "").toLowerCase() === p.sector!.toLowerCase())
      .reduce((s, x) => s + x.marketValue, 0);
    const after = ((sectorNow + qty * p.price) / acct.equity) * 100;
    add("sector_cap", after <= cfg.max_sector_pct, `${p.sector} would be ${after.toFixed(1)}% vs cap ${cfg.max_sector_pct}%`);
  }

  const ok = checks.every((c) => c.pass);
  return {
    ok,
    qty: ok ? qty : 0,
    estCost: ok ? estCost : 0,
    stopPrice: round2(p.price * (1 - cfg.stop_loss_pct / 100)),
    takeProfitPrice: round2(p.price * (1 + cfg.take_profit_pct / 100)),
    reasons: checks.filter((c) => !c.pass).map((c) => `${c.name}: ${c.detail}`),
    checks,
  };
}

// ---------------------------------------------------------------------------------------
// Exits
// ---------------------------------------------------------------------------------------

export interface HeldTrade {
  tradeId: string;
  symbol: string;
  entryTradingDayIndex: number; // index of the entry day in the trading calendar
}
export interface ExitContext {
  todayTradingDayIndex: number; // -1 if today is not a trading day
  marketOpen: boolean;
  minutesToClose: number;
  isFinalSession: boolean;
}
export type ExitAction =
  | { kind: "close"; symbol: string; reason: string }
  | { kind: "trim"; symbol: string; qty: number; reason: string };

/** Minutes before the close at which time-based exits fire. */
export const TIME_EXIT_MINUTES = 30; // start time exits half an hour before the close, so a missed minute or two cannot strand a position

/**
 * Hard rule 3: sold within max_hold_days trading days (counting the entry day), and nothing
 * left open after the final session. Hard rule 4: trim back below the cap if a position
 * drifts above max_position_pct.
 */
export function planExits(
  trades: HeldTrade[],
  positions: PositionSnapshot[],
  acct: AccountSnapshot,
  cfg: PilotConfig,
  ctx: ExitContext,
): ExitAction[] {
  const actions: ExitAction[] = [];
  if (!ctx.marketOpen) return actions;
  const closing = ctx.minutesToClose <= TIME_EXIT_MINUTES;
  for (const pos of positions) {
    const t = trades.find((x) => x.symbol === pos.symbol);
    // A position we cannot explain (no trade record) is closed: every position must come from news.
    if (!t) {
      actions.push({ kind: "close", symbol: pos.symbol, reason: "position has no matching news trade record" });
      continue;
    }
    if (cfg.sell_everything) {
      actions.push({ kind: "close", symbol: pos.symbol, reason: "Karthik asked to sell everything" });
      continue;
    }
    const lastAllowedDay = t.entryTradingDayIndex + holdDays(cfg) - 1;
    if (ctx.isFinalSession && closing) {
      actions.push({ kind: "close", symbol: pos.symbol, reason: "final session of the pilot: closing everything" });
      continue;
    }
    if (ctx.todayTradingDayIndex > lastAllowedDay) {
      actions.push({ kind: "close", symbol: pos.symbol, reason: `overdue: held past ${holdDays(cfg)} trading days` });
      continue;
    }
    if (ctx.todayTradingDayIndex === lastAllowedDay && closing) {
      actions.push({ kind: "close", symbol: pos.symbol, reason: `time exit: last allowed day (${holdDays(cfg)} trading days)` });
      continue;
    }
    const pct = (pos.marketValue / acct.equity) * 100;
    if (pct > capPct(cfg)) {
      const targetValue = (cfg.buy_target_pct / 100) * acct.equity;
      const sellQty = Math.ceil((pos.marketValue - targetValue) / pos.currentPrice);
      if (sellQty > 0) {
        actions.push({ kind: "trim", symbol: pos.symbol, qty: Math.min(sellQty, pos.qty), reason: `drifted to ${pct.toFixed(1)}% (cap ${cfg.max_position_pct}%)` });
      }
    }
  }
  return actions;
}

/** A sell can never be larger than what is held: this is what makes shorting impossible. */
export function safeSellQty(requested: number, held: number): number {
  if (!(held > 0)) return 0;
  return Math.max(0, Math.min(Math.floor(requested), Math.floor(held)));
}
