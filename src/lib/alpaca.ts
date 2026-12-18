import { PAPER_BASE_URL, DATA_BASE_URL, alpacaKeys } from "./env";

export class AlpacaError extends Error {
  constructor(public status: number, public body: string, public path: string) {
    super(`Alpaca ${status} on ${path}: ${body.slice(0, 300)}`);
  }
}

async function call<T>(base: string, path: string, init: RequestInit = {}, retries = 2): Promise<T> {
  const { keyId, secret } = alpacaKeys(); // throws if not the paper endpoint
  const url = `${base}${path}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      ...init,
      headers: {
        "APCA-API-KEY-ID": keyId,
        "APCA-API-SECRET-KEY": secret,
        "Content-Type": "application/json",
        ...(init.headers || {}),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(20_000), // a hung broker call must not eat the whole run
    });
    if (res.ok) {
      const text = await res.text();
      return (text ? JSON.parse(text) : null) as T;
    }
    const body = await res.text();
    const transient = res.status === 429 || res.status >= 500;
    if (transient && attempt < retries) {
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt + Math.random() * 250));
      continue;
    }
    throw new AlpacaError(res.status, body, path);
  }
}
const trading = <T>(path: string, init?: RequestInit) => call<T>(PAPER_BASE_URL, path, init);
const data = <T>(path: string) => call<T>(DATA_BASE_URL, path);

export interface AlpacaAccount {
  id: string; status: string; currency: string; cash: string; equity: string; last_equity: string;
  buying_power: string; portfolio_value: string; trading_blocked: boolean; account_blocked: boolean;
  multiplier: string; shorting_enabled: boolean;
}
export interface AlpacaPosition {
  symbol: string; qty: string; avg_entry_price: string; market_value: string; current_price: string;
  unrealized_pl: string; unrealized_plpc: string; side: string; asset_class: string;
}
export interface AlpacaOrder {
  id: string; client_order_id: string; symbol: string; side: "buy" | "sell"; qty: string | null;
  filled_qty: string; filled_avg_price: string | null; status: string; type: string; order_class: string;
  limit_price: string | null; stop_price: string | null; created_at: string; filled_at: string | null;
  submitted_at: string; legs?: AlpacaOrder[] | null;
}
export interface AlpacaClock { timestamp: string; is_open: boolean; next_open: string; next_close: string }
export interface AlpacaCalendarDay { date: string; open: string; close: string }
export interface AlpacaAsset { symbol: string; class: string; tradable: boolean; status: string; fractionable: boolean; name: string; exchange: string }
export interface AlpacaNews {
  id: number; headline: string; author: string; created_at: string; updated_at: string; summary: string;
  url: string; symbols: string[]; source: string; content?: string;
}
export interface Snapshot {
  latestTrade?: { p: number; t: string };
  latestQuote?: { ap: number; bp: number };
  dailyBar?: { o: number; h: number; l: number; c: number; v: number };
  prevDailyBar?: { o: number; h: number; l: number; c: number; v: number };
  minuteBar?: { c: number };
  /** Whole-market (SIP) 20-day average daily volume, completed sessions only. */
  avgVolume20?: number;
  /** Whole-market (SIP) volume so far today, up to about 16 minutes ago (free keys allow nothing newer). */
  todayVolumeSip?: number;
}

export const alpaca = {
  account: () => trading<AlpacaAccount>("/v2/account"),
  clock: () => trading<AlpacaClock>("/v2/clock"),
  /** Read-only: the broker-side safety settings (margin multiplier, shorting). */
  accountConfig: () => trading<{ no_shorting: boolean; max_margin_multiplier: string; suspend_trade: boolean }>("/v2/account/configurations"),
  calendar: (start: string, end: string) => trading<AlpacaCalendarDay[]>(`/v2/calendar?start=${start}&end=${end}`),
  positions: () => trading<AlpacaPosition[]>("/v2/positions"),
  asset: (symbol: string) => trading<AlpacaAsset>(`/v2/assets/${encodeURIComponent(symbol)}`),
  openOrders: () => trading<AlpacaOrder[]>("/v2/orders?status=open&nested=true&limit=500"),
  ordersSince: (afterIso: string) =>
    trading<AlpacaOrder[]>(`/v2/orders?status=all&nested=true&limit=500&direction=asc&after=${encodeURIComponent(afterIso)}`),
  orderByClientId: (cid: string) =>
    trading<AlpacaOrder>(`/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(cid)}`),
  submitOrder: (body: Record<string, unknown>) => trading<AlpacaOrder>("/v2/orders", { method: "POST", body: JSON.stringify(body) }),
  cancelOrder: (id: string) => trading<null>(`/v2/orders/${id}`, { method: "DELETE" }),
  closePosition: (symbol: string, qty?: number) =>
    trading<AlpacaOrder>(`/v2/positions/${encodeURIComponent(symbol)}${qty ? `?qty=${qty}` : ""}`, { method: "DELETE" }),
  portfolioHistory: (period = "1M", timeframe = "1D") =>
    trading<{ timestamp: number[]; equity: (number | null)[]; profit_loss: (number | null)[]; base_value: number }>(
      `/v2/account/portfolio/history?period=${period}&timeframe=${timeframe}&intraday_reporting=market_hours`,
    ),
  news: async (startIso: string, limit = 50): Promise<AlpacaNews[]> => {
    const out: AlpacaNews[] = [];
    let token: string | undefined;
    for (let page = 0; page < 4; page++) {
      const q = new URLSearchParams({ start: startIso, limit: String(limit), sort: "desc", include_content: "true" });
      if (token) q.set("page_token", token);
      const r = await data<{ news: AlpacaNews[]; next_page_token?: string | null }>(`/v1beta1/news?${q}`);
      out.push(...(r.news || []));
      if (!r.next_page_token) break;
      token = r.next_page_token;
    }
    return out;
  },
  snapshots: async (symbols: string[]): Promise<Record<string, Snapshot>> => {
    if (symbols.length === 0) return {};
    const q = new URLSearchParams({ symbols: symbols.join(","), feed: "iex" });
    const snaps = await data<Record<string, Snapshot>>(`/v2/stocks/snapshots?${q}`);
    // The free IEX feed carries only ~2-3% of US volume, so its "previous day" bar makes liquid stocks look
    // 30-50x thinner than they are. Replace it with the whole-market (SIP) bar for the last completed session:
    // free keys may read SIP history older than 15 minutes. The live price stays on IEX (real time).
    const full = await prevDayBarsSip(symbols).catch(() => ({} as Record<string, PrevBar>));
    for (const [sym, bar] of Object.entries(full)) if (snaps[sym]) {
      snaps[sym].prevDailyBar = { o: bar.o, h: bar.h, l: bar.l, c: bar.c, v: bar.v };
      snaps[sym].avgVolume20 = bar.avg20;
      snaps[sym].todayVolumeSip = bar.todayV;
    }
    return snaps;
  },
  /** Price of a symbol at (or just after) a given time, from 1-minute bars. */
  priceAt: async (symbol: string, iso: string): Promise<number | null> => {
    const t = new Date(iso).getTime();
    const q = new URLSearchParams({ timeframe: "1Min", start: new Date(t - 20 * 60000).toISOString(), end: new Date(t + 20 * 60000).toISOString(), limit: "100", feed: "iex" });
    const r = await data<{ bars: { t: string; c: number; o: number }[] | null }>(`/v2/stocks/${encodeURIComponent(symbol)}/bars?${q}`);
    if (!r.bars || !r.bars.length) return null;
    const nearest = r.bars.reduce((best, b) => (Math.abs(new Date(b.t).getTime() - t) < Math.abs(new Date(best.t).getTime() - t) ? b : best));
    return nearest.c;
  },
  dailyCloses: async (symbol: string, startDate: string, endDate: string) => {
    // Whole-market (SIP) daily bars; the end is kept 16 minutes in the past, as free keys require.
    const end = new Date(Math.min(Date.now() - 16 * 60000, new Date(`${endDate}T23:59:59Z`).getTime())).toISOString();
    const q = new URLSearchParams({ timeframe: "1Day", start: startDate, end, feed: "sip", limit: "100" });
    const r = await data<{ bars: { t: string; c: number; o: number }[] | null }>(`/v2/stocks/${encodeURIComponent(symbol)}/bars?${q}`);
    return r.bars || [];
  },
};

type PrevBar = { o: number; h: number; l: number; c: number; v: number; avg20: number; todayV: number };

/** Last completed session's whole-market daily bar for each symbol (SIP, at least 16 minutes old). */
async function prevDayBarsSip(symbols: string[]): Promise<Record<string, PrevBar>> {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const start = new Date(Date.now() - 35 * 86400_000).toISOString().slice(0, 10);
  const end = new Date(Date.now() - 16 * 60000).toISOString();
  const out: Record<string, PrevBar> = {};
  for (let i = 0; i < symbols.length; i += 100) {
    const chunk = symbols.slice(i, i + 100);
    let token: string | undefined;
    const all: Record<string, { t: string; o: number; h: number; l: number; c: number; v: number }[]> = {};
    do {
      const q = new URLSearchParams({ symbols: chunk.join(","), timeframe: "1Day", start, end, feed: "sip", limit: "10000", adjustment: "raw" });
      if (token) q.set("page_token", token);
      const r = await data<{ bars: typeof all | null; next_page_token?: string | null }>(`/v2/stocks/bars?${q}`);
      for (const [k, v] of Object.entries(r.bars || {})) (all[k] ||= []).push(...v);
      token = r.next_page_token || undefined;
    } while (token);
    for (const [sym, bars] of Object.entries(all)) {
      const done = bars.filter((b) => new Date(b.t).toLocaleDateString("en-CA", { timeZone: "America/New_York" }) < today);
      const last = done[done.length - 1];
      const recent = done.slice(-20);
      const avg20 = recent.length ? recent.reduce((t, b) => t + b.v, 0) / recent.length : 0;
      const todayBar = bars.find((b) => new Date(b.t).toLocaleDateString("en-CA", { timeZone: "America/New_York" }) === today);
      if (last) out[sym] = { o: last.o, h: last.h, l: last.l, c: last.c, v: last.v, avg20, todayV: todayBar?.v ?? 0 };
    }
  }
  return out;
}
