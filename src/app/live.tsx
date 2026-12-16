"use client";
/* Live panels. They start from the numbers the server drew the page with, then refresh on their own:
   every 15 s while the US market is open, every 60 s while it is closed, and never while the tab is hidden. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { LiveBook, FeedItem, Pulse } from "@/lib/live";

const money = (n: number, d = 0) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const sgnMoney = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const pct = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(2)}%`;
const tone = (n: number) => (Math.abs(n) < 0.005 ? "flat" : n > 0 ? "up" : "down");
const arrow = (n: number) => (Math.abs(n) < 0.005 ? "–" : n > 0 ? "↑" : "↓");

function span(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m ${String(sec).padStart(2, "0")}s`;
}
function agoText(iso: string | null, now: number) {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  return s < 10 ? "just now" : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
}
const ist = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });

/** A one-second clock shared by every live element on the page. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return now;
}

/* One poller per endpoint, shared by every panel that reads it. */
function makeStore<T extends { marketOpen: boolean }>(url: string) {
  let data: T | null = null, err = false, timer: ReturnType<typeof setTimeout> | null = null;
  const subs = new Set<() => void>();
  const emit = () => subs.forEach((f) => f());
  const schedule = () => { if (timer) clearTimeout(timer); timer = setTimeout(load, data?.marketOpen ? 15_000 : 60_000); };
  async function load() {
    if (document.hidden) return schedule();
    try {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      data = await r.json(); err = false;
    } catch { err = true; }
    emit(); schedule();
  }
  const onVisible = () => { if (!document.hidden) load(); };
  return {
    seed(v: T) { if (!data) data = v; },
    subscribe(f: () => void) {
      subs.add(f);
      if (subs.size === 1) { schedule(); document.addEventListener("visibilitychange", onVisible); }
      return () => { subs.delete(f); if (!subs.size) { if (timer) clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); } };
    },
    get: () => data, err: () => err, refresh: load,
  };
}
const bookStore = makeStore<LiveBook>("/api/live");
const pulseStore = makeStore<Pulse>("/api/pulse");

function useStore<T extends { marketOpen: boolean }>(store: ReturnType<typeof makeStore<T>>, initial: T) {
  store.seed(initial);
  const data = useSyncExternalStore(store.subscribe, () => store.get() ?? initial, () => initial);
  const err = useSyncExternalStore(store.subscribe, store.err, () => false);
  return { data, err, refresh: store.refresh };
}

function LiveBadge({ at, open, err, onRefresh }: { at: string; open: boolean; err: boolean; onRefresh?: () => void }) {
  const now = useNow();
  return (
    <span className={`livebadge ${err ? "bad" : open ? "on" : ""}`} suppressHydrationWarning>
      <i />{err ? "Reconnecting" : open ? "Live" : "Market closed"} · updated {agoText(at, now)}
      {onRefresh ? <button type="button" onClick={onRefresh} aria-label="Refresh now">Refresh</button> : null}
    </span>
  );
}

/** Live holdings: price, today's move, result, weight, and where the price sits between its stop-loss and target. */
export function LiveHoldings({ initial, compact = false }: { initial: LiveBook; compact?: boolean }) {
  const { data, err, refresh } = useStore(bookStore, initial);
  const now = useNow();
  const prev = useRef(new Map<string, number>());
  const [flash, setFlash] = useState<Record<string, "up" | "down">>({});
  useEffect(() => {
    const f: Record<string, "up" | "down"> = {};
    for (const h of data.holdings) {
      const p = prev.current.get(h.symbol);
      if (p !== undefined && p !== h.price) f[h.symbol] = h.price > p ? "up" : "down";
      prev.current.set(h.symbol, h.price);
    }
    if (Object.keys(f).length) { setFlash(f); const t = setTimeout(() => setFlash({}), 1400); return () => clearTimeout(t); }
  }, [data]);
  const invested = data.holdings.reduce((s, h) => s + h.value, 0);
  const openPl = data.holdings.reduce((s, h) => s + h.pl, 0);

  return (
    <section className={`pnl s${compact ? 12 : 8} live-pnl`} aria-label="Holdings right now">
      <div className="pnl-h">
        <h2>Holdings right now</h2>
        <LiveBadge at={data.at} open={data.marketOpen} err={err} onRefresh={refresh} />
      </div>
      <div className="live-sum">
        <div><span>Portfolio</span><b>{money(data.equity)}</b></div>
        <div><span>Today</span><b className={tone(data.dayChange)}>{arrow(data.dayChange)} {sgnMoney(data.dayChange)} <small>{pct(data.dayPct)}</small></b></div>
        <div><span>Invested</span><b>{money(invested)}</b></div>
        <div><span>Open result</span><b className={tone(openPl)}>{arrow(openPl)} {sgnMoney(openPl)}</b></div>
      </div>
      {data.holdings.length === 0 ? (
        <div className="live-empty">
          <b>No open holdings. All {money(data.cash)} is in cash.</b>
          <span>{data.marketOpen
            ? "The market is open. A buy appears here the moment fresh company news passes every check."
            : <>The US market opens in <b className="mono" suppressHydrationWarning>{span(new Date(data.nextOpen).getTime() - now)}</b> ({ist(data.nextOpen)} IST). Buys can only happen while it is open.</>}</span>
        </div>
      ) : (
        <div className="scroll">
          <table className="pos live-pos">
            <thead><tr><th>Stock</th><th className="n">Price</th><th className="n">Today</th><th className="n">Value · weight</th><th className="n">Result</th>{compact ? null : <th>Stop ◂ price ▸ target</th>}<th className="n">Day</th></tr></thead>
            <tbody>
              {data.holdings.map((h) => {
                const range = h.stop != null && h.target != null && h.target > h.stop ? Math.min(100, Math.max(0, ((h.price - h.stop) / (h.target - h.stop)) * 100)) : null;
                const entry = h.stop != null && h.target != null && h.target > h.stop ? Math.min(100, Math.max(0, ((h.avg - h.stop) / (h.target - h.stop)) * 100)) : null;
                return (
                  <tr key={h.symbol} className={flash[h.symbol] ? `flash-${flash[h.symbol]}` : ""}>
                    <td>{h.tradeId ? <a className="ticker" href={`/trades/${h.tradeId}`}>{h.symbol}</a> : <b className="ticker">{h.symbol}</b>}<small className="muted"> {h.qty} sh @ {money(h.avg, 2)}</small></td>
                    <td className="n mono">{money(h.price, 2)}</td>
                    <td className="n">{h.dayPct === null ? "—" : <span className={`delta ${tone(h.dayPct)}`}>{arrow(h.dayPct)} {pct(h.dayPct)}</span>}</td>
                    <td className="n"><span className="mono">{money(h.value)}</span><span className="wbar" aria-label={`${h.weight.toFixed(1)}% of the portfolio`}><i style={{ width: `${Math.min(100, h.weight * 10)}%` }} /></span><small className="muted">{h.weight.toFixed(1)}%</small></td>
                    <td className="n"><span className={`delta ${tone(h.pl)}`}>{arrow(h.pl)} {sgnMoney(h.pl)} · {pct(h.plPct)}</span></td>
                    {compact ? null : (
                      <td>
                        {range === null ? "—" : (
                          <span className="range" aria-label={`Price ${money(h.price, 2)} between stop ${money(h.stop!, 2)} and target ${money(h.target!, 2)}`}>
                            <small>{money(h.stop!, 2)}</small>
                            <span className="rtrack"><i className="rentry" style={{ left: `${entry}%` }} /><i className={`rnow ${tone(h.pl)}`} style={{ left: `${range}%` }} /></span>
                            <small>{money(h.target!, 2)}</small>
                          </span>
                        )}
                      </td>
                    )}
                    <td className="n">{h.day ? `${h.day} of ${h.maxDays}` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const KIND: Record<FeedItem["kind"], string> = { bought: "Bought", sold: "Sold", skipped: "Skipped", blocked: "Blocked", email: "Email", report: "Report" };

/** Everything the system just did, newest first, refreshed with the holdings. */
export function LiveFeed({ initial }: { initial: LiveBook }) {
  const { data, err } = useStore(bookStore, initial);
  const now = useNow();
  return (
    <section className="pnl s4 live-pnl" aria-label="Live activity">
      <div className="pnl-h">
        <h2>Live activity</h2>
        <span className="aside" suppressHydrationWarning>last run {agoText(data.lastRun, now)}{err ? " · reconnecting" : ""}</span>
      </div>
      <ol className="feed">
        {data.feed.length === 0 ? <li className="muted">Nothing yet. Every news item reviewed, order and email shows here.</li> : null}
        {data.feed.map((f, i) => (
          <li key={`${f.at}-${i}`}>
            <span className={`fk ${f.kind}`}>{KIND[f.kind]}</span>
            <div><b>{f.symbol ? <span className="ticker">{f.symbol}</span> : null}{f.symbol ? " " : ""}{f.text}</b><small suppressHydrationWarning>{agoText(f.at, now)} · {ist(f.at)} IST</small></div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Public pulse for the home page: market clock, heartbeat and counts. No money. */
export function PulseCard({ initial }: { initial: Pulse }) {
  const { data, err } = useStore(pulseStore, initial);
  const now = useNow();
  const target = data.marketOpen && data.closeAt ? data.closeAt : data.nextOpen;
  const healthy = !!data.lastRun && now - new Date(data.lastRun).getTime() < 5 * 60_000;
  return (
    <aside className="pulse" aria-label="The system right now">
      <div className="pulse-top">
        <LiveBadge at={data.at} open={data.marketOpen} err={err} />
        <span className="muted small">Session {data.session} of {data.sessions}</span>
      </div>
      <div className="clock">
        <span>{data.pilotOver ? "Pilot finished" : data.marketOpen ? "US market closes in" : "US market opens in"}</span>
        <b className="mono" suppressHydrationWarning>{data.pilotOver ? "—" : span(new Date(target).getTime() - now)}</b>
        <small>{data.pilotOver ? "Everything was sold before the last close." : `${ist(target)} IST`}</small>
      </div>
      <dl className="pulse-grid">
        <div><dt>Company news read</dt><dd className="mono">{data.news24.toLocaleString("en-US")}</dd><small>last 24 hours</small></div>
        <div><dt>Reviewed this session</dt><dd className="mono">{data.screened}</dd><small>{data.bought} bought</small></div>
        <div><dt>Open positions</dt><dd className="mono">{data.openPositions}</dd><small>at most 12</small></div>
        <div><dt>Completed trades</dt><dd className="mono">{data.completed}<small> / 20</small></dd><small>target by 18 Dec</small></div>
      </dl>
      <div className="pulse-foot">
        <span suppressHydrationWarning><i className={`dot ${healthy ? "on" : "off"}`} />{healthy ? "Running" : "Check the system"} · last run {agoText(data.lastRun, now)}</span>
        <span>{data.runs24} runs, {data.errors24} {data.errors24 === 1 ? "error" : "errors"} in 24 h</span>
        <span>S&amp;P 500 {data.spy ? `$${data.spy.toFixed(2)}` : "—"}{data.spyDayPct !== null ? <b className={`delta ${tone(data.spyDayPct)}`}> {arrow(data.spyDayPct)} {pct(data.spyDayPct)}</b> : null}</span>
        <span>Rules v{data.rulesVersion}</span>
      </div>
    </aside>
  );
}
