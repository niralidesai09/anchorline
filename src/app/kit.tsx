/* The trading-desk kit: app shell with a side rail and ticker, panels, KPI tiles and small charts.
   Every chart is plain SVG drawn from real numbers; green and red always come with a sign or a word. */
import type { Role } from "@/lib/session";
import { Icon, pctS, usd } from "./ui";
import { ThemeToggle, RailToggle } from "./theme";
import { cookies } from "next/headers";

const RAIL: Record<Role, { id: Role; label: string; sub: string; d: string }[]> = {
  karthik: [
    { id: "karthik", label: "Desk", sub: "Karthik", d: "M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z" },
    { id: "family", label: "Family", sub: "Sample family", d: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20a6 6 0 0 1 12 0M17 11a2.5 2.5 0 1 0 0-5M21 20a5 5 0 0 0-4-4.9" },
    { id: "anand", label: "Owner", sub: "Mr Anand", d: "M3 8l4 3 5-6 5 6 4-3-2 11H5zM5 19h14" },
  ],
  family: [],
  anand: [],
};

function Mark() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
      <circle cx="12" cy="5" r="2.25" />
      <path d="M12 7.5V20M5 13a7 7 0 0 0 14 0M8.5 11h7" />
    </svg>
  );
}

export interface TickItem { k: string; v: string; d?: number | null; s?: string; ok?: boolean }

/** App shell: a side rail on wide screens, a top bar with tabs on phones, and a live ticker line. */
const HOME_D = "M3 11l9-7 9 7M5 10v10h5v-6h4v6h5V10";

export async function Shell({ role, on, ticker, children }: { role: Role; on: Role; ticker?: TickItem[]; children: React.ReactNode }) {
  const items = RAIL[role].length ? RAIL[role] : RAIL.karthik.filter((x) => x.id === role);
  const min = (await cookies()).get("rail")?.value === "min";
  return (
    <div className={`app${min ? " rail-min" : ""}`}>
      <aside className="rail" aria-label="Views">
        <div className="rail-top"><a className="mark" href="/" title="Home"><Mark /><span className="rl">Anchorline</span></a><RailToggle /></div>
        <span className="paper">PAPER · $100K PILOT</span>
        <nav>
          <a href="/" title="Home: what is where">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={HOME_D} /></svg>
            <span><b>Home</b><small>What is where</small></span>
          </a>
          {items.map((v) => (
            <a key={v.id} href={`/${v.id}`} title={v.label} aria-current={v.id === on ? "page" : undefined}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={v.d} /></svg>
              <span><b>{v.label}</b><small>{v.sub}</small></span>
            </a>
          ))}
        </nav>
        <ThemeToggle />
        <a className="rail-out" href="/api/auth?logout=1" title="Sign out"><Icon name="out" size={16} /><span className="rl">Sign out</span></a>
      </aside>
      <div className="stage">
        <header className="topbar">
          <a className="mark only-phone" href="/" aria-label="Anchorline home"><Mark />Anchorline</a>
          {RAIL[role].length ? (
            <nav className="tabs only-phone" aria-label="Views">
              {RAIL[role].map((v) => <a key={v.id} href={`/${v.id}`} aria-current={v.id === on ? "page" : undefined}>{v.label}</a>)}
            </nav>
          ) : null}
          <ThemeToggle className="only-phone" />
          <a className="signout only-phone" href="/api/auth?logout=1" aria-label="Sign out"><Icon name="out" size={17} /></a>
          {ticker ? (
            <div className="ticker-line" aria-label="Status">
              {ticker.map((t) => (
                <span key={t.k} className="tk">
                  <span className="tk-k">{t.k}</span>
                  <b className={t.ok === false ? "bad" : t.ok ? "good" : ""}>{t.ok !== undefined ? <i className={`dot ${t.ok ? "on" : "off"}`} /> : null}{t.v}</b>
                  {t.d !== undefined && t.d !== null ? <Delta pct={t.d} /> : null}
                  {t.s ? <span className="tk-s">{t.s}</span> : null}
                </span>
              ))}
            </div>
          ) : null}
        </header>
        <main className="desk">{children}</main>
      </div>
    </div>
  );
}

/** Small signed move: arrow + sign + number, coloured, never colour alone. */
export function Delta({ pct, value, suffix = "%" }: { pct: number; value?: number; suffix?: string }) {
  const t = Math.abs(pct) < 0.005 ? "flat" : pct > 0 ? "up" : "down";
  return (
    <span className={`delta ${t}`}>
      <Icon name={t} size={12} />
      {value !== undefined ? <>{value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toLocaleString("en-US", { maximumFractionDigits: 0 })} </> : null}
      {suffix === "%" ? pctS(pct) : `${pct > 0 ? "+" : pct < 0 ? "−" : ""}${Math.abs(pct).toFixed(2)}${suffix}`}
    </span>
  );
}

/** The opening sentence every view starts with. */
export function Lede({ kicker, children }: { kicker: string; children: React.ReactNode }) {
  return (
    <section className="lede">
      <span className="kicker">{kicker}</span>
      <h1>{children}</h1>
    </section>
  );
}

export function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid">{children}</div>;
}

export function Panel({ title, aside, span = 12, tall, id, children, flush }: { title?: string; aside?: React.ReactNode; span?: 3 | 4 | 5 | 6 | 7 | 8 | 12; tall?: boolean; id?: string; flush?: boolean; children: React.ReactNode }) {
  return (
    <section className={`pnl s${span}${tall ? " tall" : ""}${flush ? " flush" : ""}`} id={id}>
      {title ? <header className="pnl-h"><h2>{title}</h2>{aside ? <span className="aside">{aside}</span> : null}</header> : null}
      <div className="pnl-b">{children}</div>
    </section>
  );
}

/** A KPI tile: label, a big monospaced value, and a line under it. */
export function Kpi({ label, value, sub, hero, span = 3, accent }: { label: string; value: React.ReactNode; sub?: React.ReactNode; hero?: boolean; span?: 3 | 4 | 6; accent?: string }) {
  return (
    <section className={`kpi s${span}${hero ? " hero-kpi" : ""}`} style={accent ? ({ "--kpi": accent } as React.CSSProperties) : undefined}>
      <span className="kpi-k">{label}</span>
      <span className="kpi-v">{value}</span>
      {sub ? <span className="kpi-s">{sub}</span> : null}
    </section>
  );
}

/** Donut of named parts, with the main figure in the middle and a legend beside it. */
export function Donut({ parts, center, sub, label, size = 150, legend }: { parts: { label: string; value: number; color: string; note?: string }[]; center: string; sub?: string; label: string; size?: number; legend?: { label: string; value: number; color: string; note?: string }[] }) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0) || 1;
  const r = 52, c = 2 * Math.PI * r;
  let off = 0;
  return (
    <div className="donut">
      <svg width={size} height={size} viewBox="0 0 140 140" role="img" aria-label={`${label}: ${parts.map((p) => `${p.label} ${Math.round((p.value / total) * 100)}%`).join(", ")}`}>
        <circle cx="70" cy="70" r={r} fill="none" stroke="var(--raised)" strokeWidth="16" />
        {parts.filter((p) => p.value > 0).map((p) => {
          const len = (p.value / total) * c;
          const el = <circle key={p.label} cx="70" cy="70" r={r} fill="none" stroke={p.color} strokeWidth="16" strokeDasharray={`${Math.max(0, len - 1.5)} ${c}`} strokeDashoffset={-off} transform="rotate(-90 70 70)" />;
          off += len;
          return el;
        })}
        <text x="70" y="68" textAnchor="middle" fontSize="20" fontWeight="650" fill="var(--text)" fontFamily="var(--mono)">{center}</text>
        {sub ? <text x="70" y="88" textAnchor="middle" fontSize="11" fill="var(--text-3)">{sub}</text> : null}
      </svg>
      <ul className="legend-list">
        {(legend ?? parts).map((p) => (
          <li key={p.label}><i style={{ background: p.color }} /><span>{p.label}</span><b className="mono">{p.note ?? `${((p.value / total) * 100).toFixed(1)}%`}</b></li>
        ))}
      </ul>
    </div>
  );
}

/** A half-circle gauge: how far a number is towards a limit or a target. */
export function Gauge({ value, max, label, display, sub, color = "var(--accent)" }: { value: number; max: number; label: string; display: string; sub?: string; color?: string }) {
  const f = Math.max(0, Math.min(1, max ? value / max : 0));
  const r = 54, len = Math.PI * r;
  return (
    <figure className="gauge" aria-label={`${label}: ${display}${sub ? `, ${sub}` : ""}`}>
      <svg viewBox="0 0 140 82" role="img" aria-hidden>
        <path d="M16 74 A54 54 0 0 1 124 74" fill="none" stroke="var(--raised)" strokeWidth="12" strokeLinecap="round" />
        <path d="M16 74 A54 54 0 0 1 124 74" fill="none" stroke={color} strokeWidth="12" strokeLinecap="round" strokeDasharray={`${f * len} ${len}`} />
        <text x="70" y="66" textAnchor="middle" fontSize="22" fontWeight="650" fill="var(--text)" fontFamily="var(--mono)">{display}</text>
      </svg>
      <figcaption><b>{label}</b>{sub ? <span>{sub}</span> : null}</figcaption>
    </figure>
  );
}

/** Vertical bars with a few labels along the bottom. */
export function Bars({ data, label, color = "var(--c-blue)", highlightLast, unit = "" }: { data: { label: string; value: number }[]; label: string; color?: string; highlightLast?: boolean; unit?: string }) {
  const W = 480, H = 150, PB = 22, PT = 14;
  const max = Math.max(1, ...data.map((d) => d.value));
  const bw = W / data.length;
  const every = Math.ceil(data.length / 6);
  const total = data.reduce((s, d) => s + d.value, 0);
  return (
    <svg className="bars" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}: ${total}${unit} in total; highest ${max}${unit}`}>
      {[0.5, 1].map((g) => <line key={g} x1="0" x2={W} y1={H - PB - (H - PB - PT) * g} y2={H - PB - (H - PB - PT) * g} stroke="var(--line)" strokeDasharray="3 5" />)}
      {data.map((d, i) => {
        const h = (d.value / max) * (H - PB - PT);
        const last = highlightLast && i === data.length - 1;
        return (
          <g key={i}>
            <rect x={i * bw + bw * 0.18} y={H - PB - h} width={bw * 0.64} height={Math.max(d.value ? 2 : 0, h)} rx="2" fill={last ? "var(--accent)" : color} opacity={d.value ? 1 : 0.25} />
            {i % every === 0 ? <text x={i * bw + bw / 2} y={H - 6} fontSize="10.5" textAnchor="middle" fill="var(--text-3)" fontFamily="var(--mono)">{d.label}</text> : null}
          </g>
        );
      })}
      <text x={W} y="11" fontSize="11" textAnchor="end" fill="var(--text-3)" fontFamily="var(--mono)">max {max}{unit}</text>
    </svg>
  );
}

/** A limit meter: used / limit, the bar turns red only past the limit. */
export function Meter({ label, used, limit, fmt, note }: { label: string; used: number; limit: number; fmt: (n: number) => string; note?: string }) {
  const f = limit ? Math.min(1, Math.max(0, used / limit)) : 0;
  const over = used > limit;
  return (
    <div className="mtr">
      <div className="mtr-h"><span>{label}</span><b className="mono">{fmt(used)} <span className="faint">/ {fmt(limit)}</span></b></div>
      <div className="mtr-t"><span className={over ? "over" : ""} style={{ width: `${f * 100}%` }} /></div>
      {note ? <div className="mtr-n">{note}</div> : null}
    </div>
  );
}

export const money = (n: number) => usd(n);
