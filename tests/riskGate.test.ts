import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { DEFAULT_CONFIG, normalizeConfig, type PilotConfig } from "@/lib/config";
import {
  evaluateBuy, planExits, safeSellQty, availableCash,
  type AccountSnapshot, type BuyProposal, type GateContext, type PositionSnapshot, type OpenOrderSnapshot,
} from "@/lib/riskGate";
import { assertPaperOnly } from "@/lib/env";

const NOW = new Date("2026-12-15T16:00:00Z"); // 11:00 ET, market open
const acct: AccountSnapshot = { equity: 100_000, cash: 100_000, lastEquity: 100_000 };
const ctx = (over: Partial<GateContext> = {}): GateContext => ({
  now: NOW, marketOpen: true, minutesSinceOpen: 90, minutesToClose: 300, isFinalSession: false,
  newTradesToday: 0, alreadyTradedEventIds: new Set(), ...over,
});
const prop = (over: Partial<BuyProposal> = {}): BuyProposal => ({
  eventId: "evt-1", symbol: "ACME", price: 50, sector: "technology",
  newsUrl: "https://www.example.com/acme-beats", newsPublishedAt: "2026-12-15T15:30:00Z",
  confidence: 0.8, sizePct: 9, assetClass: "us_equity", tradable: true,
  prevDayDollarVolume: 500_000_000, premovePct: 1, ...over,
});
const cfg: PilotConfig = normalizeConfig({});

describe("risk gate: buys", () => {
  it("accepts a clean proposal and sizes at or under 9% of the portfolio", () => {
    const d = evaluateBuy(prop(), acct, [], [], cfg, ctx());
    expect(d.ok).toBe(true);
    expect(d.qty * 50).toBeLessThanOrEqual(9_000);
    expect(d.qty).toBe(180);
  });

  it("never exceeds 10% of portfolio even if the model asks for 50%", () => {
    const d = evaluateBuy(prop({ sizePct: 50 }), acct, [], [], cfg, ctx());
    expect(d.qty * 50).toBeLessThanOrEqual(10_000);
  });

  it.each([1, 3, 47, 199.99, 2500, 9500])("10%% cap holds at price $%s", (price) => {
    const d = evaluateBuy(prop({ price, sizePct: 100 }), acct, [], [], { ...cfg, buy_target_pct: 25, max_position_pct: 10, min_price: 0 }, ctx());
    expect(d.qty * price).toBeLessThanOrEqual(10_000);
  });

  it("rejects a buy with no news link", () => {
    const d = evaluateBuy(prop({ newsUrl: "" }), acct, [], [], cfg, ctx());
    expect(d.ok).toBe(false);
    expect(d.reasons.join()).toMatch(/news_link/);
  });

  it("rejects reuse of the same news event", () => {
    const d = evaluateBuy(prop(), acct, [], [], cfg, ctx({ alreadyTradedEventIds: new Set(["evt-1"]) }));
    expect(d.ok).toBe(false);
  });

  it("never spends more than free cash, counting pending orders and the reserve", () => {
    const poor: AccountSnapshot = { equity: 100_000, cash: 6_000, lastEquity: 100_000 };
    const pending: OpenOrderSnapshot[] = [{ symbol: "XYZ", side: "buy", qty: 50, estPrice: 40 }];
    const d = evaluateBuy(prop(), poor, [], pending, cfg, ctx());
    const free = availableCash(poor, pending, cfg);
    expect(d.estCost).toBeLessThanOrEqual(free);
    expect(poor.cash - 50 * 40 * 1.01 - d.estCost).toBeGreaterThanOrEqual(0);
  });

  it("refuses when there is no free cash at all (no margin)", () => {
    const broke: AccountSnapshot = { equity: 100_000, cash: 500, lastEquity: 100_000 };
    const d = evaluateBuy(prop(), broke, [], [], cfg, ctx());
    expect(d.ok).toBe(false);
    expect(d.qty).toBe(0);
  });

  it("refuses non-equities (options, crypto)", () => {
    expect(evaluateBuy(prop({ assetClass: "crypto" }), acct, [], [], cfg, ctx()).ok).toBe(false);
    expect(evaluateBuy(prop({ assetClass: "us_option" }), acct, [], [], cfg, ctx()).ok).toBe(false);
    expect(evaluateBuy(prop({ symbol: "BTC/USD" }), acct, [], [], cfg, ctx()).ok).toBe(false);
  });

  it("refuses penny stocks, illiquid stocks, stale news, and moves that already happened", () => {
    expect(evaluateBuy(prop({ price: 2 }), acct, [], [], cfg, ctx()).ok).toBe(false);
    expect(evaluateBuy(prop({ prevDayDollarVolume: 1_000_000 }), acct, [], [], cfg, ctx()).ok).toBe(false);
    expect(evaluateBuy(prop({ newsPublishedAt: "2026-12-14T10:00:00Z" }), acct, [], [], cfg, ctx()).ok).toBe(false);
    expect(evaluateBuy(prop({ premovePct: 12 }), acct, [], [], cfg, ctx()).ok).toBe(false);
  });

  it("refuses low confidence", () => {
    expect(evaluateBuy(prop({ confidence: 0.4 }), acct, [], [], cfg, ctx()).ok).toBe(false);
  });

  it("stops new buys after the daily loss limit", () => {
    const down: AccountSnapshot = { equity: 96_000, cash: 96_000, lastEquity: 100_000 };
    expect(evaluateBuy(prop(), down, [], [], cfg, ctx()).ok).toBe(false);
  });

  it("refuses when paused, when market is closed, or too close to the close", () => {
    expect(evaluateBuy(prop(), acct, [], [], { ...cfg, trading_paused: true }, ctx()).ok).toBe(false);
    expect(evaluateBuy(prop(), acct, [], [], cfg, ctx({ marketOpen: false })).ok).toBe(false);
    expect(evaluateBuy(prop(), acct, [], [], cfg, ctx({ minutesToClose: 10 })).ok).toBe(false);
    expect(evaluateBuy(prop(), acct, [], [], cfg, ctx({ isFinalSession: true, minutesToClose: 45 })).ok).toBe(false);
  });

  it("refuses a second position in a symbol already held", () => {
    const pos: PositionSnapshot[] = [{ symbol: "ACME", qty: 10, marketValue: 500, currentPrice: 50 }];
    expect(evaluateBuy(prop(), acct, pos, [], cfg, ctx()).ok).toBe(false);
  });

  it("enforces the sector cap", () => {
    const pos: PositionSnapshot[] = [
      { symbol: "AAA", qty: 1, marketValue: 9_000, currentPrice: 9000, sector: "technology" },
      { symbol: "BBB", qty: 1, marketValue: 9_000, currentPrice: 9000, sector: "technology" },
      { symbol: "CCC", qty: 1, marketValue: 9_000, currentPrice: 9000, sector: "technology" },
    ];
    expect(evaluateBuy(prop(), acct, pos, [], cfg, ctx()).ok).toBe(false);
    expect(evaluateBuy(prop({ sector: "energy" }), acct, pos, [], cfg, ctx()).ok).toBe(true);
  });

  it("respects banned symbols and excluded sectors from Karthik's config", () => {
    const c2 = normalizeConfig({ banned_symbols: ["acme"], excluded_sectors: ["Energy"] });
    expect(evaluateBuy(prop(), acct, [], [], c2, ctx()).ok).toBe(false);
    expect(evaluateBuy(prop({ symbol: "XOM", sector: "energy" }), acct, [], [], c2, ctx()).ok).toBe(false);
  });

  it("brackets every buy with a stop below and a target above the price", () => {
    const d = evaluateBuy(prop(), acct, [], [], cfg, ctx());
    expect(d.stopPrice).toBeLessThan(50);
    expect(d.takeProfitPrice).toBeGreaterThan(50);
  });

  it("fuzz: 5,000 random proposals never break the cash or 10% rules", () => {
    let seed = 42;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 5000; i++) {
      const a: AccountSnapshot = { equity: 50_000 + rnd() * 100_000, cash: rnd() * 120_000, lastEquity: 100_000 };
      const pending: OpenOrderSnapshot[] = rnd() < 0.5 ? [] : [{ symbol: "PND", side: "buy", qty: Math.floor(rnd() * 100), estPrice: rnd() * 300 }];
      const p = prop({ price: 0.5 + rnd() * 3000, sizePct: rnd() * 100, confidence: rnd() });
      const d = evaluateBuy(p, a, [], pending, cfg, ctx());
      if (d.ok) {
        expect(d.qty * p.price).toBeLessThanOrEqual((cfg.max_position_pct / 100) * a.equity + 1e-6);
        expect(a.cash - pending.reduce((s, o) => s + o.qty * o.estPrice * 1.01, 0) - d.estCost).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe("risk gate: exits", () => {
  const pos: PositionSnapshot[] = [{ symbol: "ACME", qty: 100, marketValue: 5_000, currentPrice: 50 }];
  const trades = [{ tradeId: "t1", symbol: "ACME", entryTradingDayIndex: 0 }];
  const ex = (o: Partial<Parameters<typeof planExits>[4]> = {}) => ({ todayTradingDayIndex: 0, marketOpen: true, minutesToClose: 200, isFinalSession: false, ...o });

  it("holds during the allowed window", () => {
    expect(planExits(trades, pos, acct, cfg, ex({ todayTradingDayIndex: 1 }))).toEqual([]);
  });
  it("sells before the close on the third trading day", () => {
    const a = planExits(trades, pos, acct, cfg, ex({ todayTradingDayIndex: 2, minutesToClose: 10 }));
    expect(a[0]).toMatchObject({ kind: "close", symbol: "ACME" });
  });
  it("sells immediately if overdue (e.g. system was down)", () => {
    const a = planExits(trades, pos, acct, cfg, ex({ todayTradingDayIndex: 3, minutesToClose: 300 }));
    expect(a[0].kind).toBe("close");
  });
  it("closes everything at the end of the final session", () => {
    const a = planExits(trades, pos, acct, cfg, ex({ isFinalSession: true, minutesToClose: 12 }));
    expect(a).toHaveLength(1);
  });
  it("closes positions that have no news trade behind them", () => {
    const a = planExits([], pos, acct, cfg, ex());
    expect(a[0].reason).toMatch(/no matching news/);
  });
  it("trims a position that drifted above 10%", () => {
    const big: PositionSnapshot[] = [{ symbol: "ACME", qty: 220, marketValue: 11_000, currentPrice: 50 }];
    const a = planExits(trades, big, acct, cfg, ex());
    expect(a[0]).toMatchObject({ kind: "trim", symbol: "ACME" });
    if (a[0].kind === "trim") expect(11_000 - a[0].qty * 50).toBeLessThanOrEqual(10_000);
  });
  it("respects a shorter hold if Karthik changes max_hold_days to 1", () => {
    const a = planExits(trades, pos, acct, { ...cfg, max_hold_days: 1 }, ex({ minutesToClose: 10 }));
    expect(a[0].kind).toBe("close");
  });
  it("never sells more than is held (no shorting)", () => {
    expect(safeSellQty(500, 100)).toBe(100);
    expect(safeSellQty(5, 0)).toBe(0);
    expect(safeSellQty(-3, 10)).toBe(0);
  });
});

describe("paper-only guard", () => {
  const prev = process.env.ALPACA_BASE_URL;
  afterEach(() => { process.env.ALPACA_BASE_URL = prev; });
  it("refuses to start against a live endpoint", () => {
    process.env.ALPACA_BASE_URL = "https://api.alpaca.markets";
    expect(() => assertPaperOnly()).toThrow(/REFUSING/);
  });
  it("starts against the paper endpoint", () => {
    process.env.ALPACA_BASE_URL = "https://paper-api.alpaca.markets";
    expect(() => assertPaperOnly()).not.toThrow();
  });
});

describe("config", () => {
  it("rejects values outside absolute limits", () => {
    expect(() => normalizeConfig({ max_position_pct: 60 })).toThrow();
  });
  it("keeps the buy target below the cap", () => {
    expect(normalizeConfig({ max_position_pct: 5 }).buy_target_pct).toBeLessThanOrEqual(5);
  });
  it("defaults match the brief", () => {
    expect(DEFAULT_CONFIG.max_position_pct).toBe(10);
    expect(DEFAULT_CONFIG.max_hold_days).toBe(3);
  });
});

describe("kill criterion and emergency brake", () => {
  it("blocks new buys once the portfolio is 8% below where it started", () => {
    const down = { ...acct, equity: 91_900, lastEquity: 92_000, cash: 91_900 };
    const d = evaluateBuy(prop(), down, [], [], cfg, ctx({ startEquity: 100_000 }));
    expect(d.ok).toBe(false);
    expect(d.reasons.join(" ")).toMatch(/pilot_drawdown_kill/);
  });
  it("still allows buys at a smaller drawdown", () => {
    const down = { ...acct, equity: 95_000, lastEquity: 95_500, cash: 95_000 };
    expect(evaluateBuy(prop(), down, [], [], cfg, ctx({ startEquity: 100_000 })).ok).toBe(true);
  });
  it("TRADING_HALT stops every new buy", () => {
    const d = evaluateBuy(prop(), acct, [], [], cfg, ctx({ emergencyBrake: true }));
    expect(d.ok).toBe(false);
    expect(d.reasons.join(" ")).toMatch(/emergency_brake_off/);
  });
});
