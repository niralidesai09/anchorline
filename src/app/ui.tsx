import type { Role } from "@/lib/session";
import type { Point } from "@/lib/dashboard";

export const usd = (n: number, digits = 0) =>
  `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
export const signed = (n: number, digits = 0) => `${n > 0 ? "+" : n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: digits })}`;
export const pctS = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(2)}%`;
export const tone = (n: number) => (n > 0 ? "up" : n < 0 ? "down" : "flat");
export const word = (n: number) => (n > 0 ? "up" : n < 0 ? "down" : "flat");

/* ---------- icons: one stroke family, drawn here ---------- */
const PATHS = {
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  flat: "M5 12h14",
  check: "M5 12.5l4.5 4.5L19 7",
  x: "M6 6l12 12M18 6L6 18",
  watch: "M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
  chevron: "M9 6l6 6-6 6",
  arrow: "M5 12h14M13 6l6 6-6 6",
  external: "M14 5h5v5M19 5l-8 8M18 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4",
  out: "M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01",
} as const;
export function Icon({ name, size = 16, label }: { name: keyof typeof PATHS; size?: number; label?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <path d={PATHS[name]} />
    </svg>
  );
}

function Mark() {
  // An anchor line: a fixed point above, the waterline below.
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
      <circle cx="12" cy="5" r="2.25" />
      <path d="M12 7.5V20M5 13a7 7 0 0 0 14 0M8.5 11h7" />
    </svg>
  );
}

/* ---------- shell ---------- */
export function Nav({ role, on }: { role: Role; on: Role }) {
  const views: { id: Role; label: string }[] =
    role === "karthik"
      ? [{ id: "karthik", label: "Desk" }, { id: "family", label: "Family" }, { id: "anand", label: "Owner" }]
      : [];
  return (
    <header className="bar-top">
      <div className="inner">
        <a className="mark" href={`/${role}`}><Mark />Anchorline</a>
        <span className="paper">PAPER</span>
        {views.length ? (
          <nav className="tabs" aria-label="Views">
            {views.map((v) => (
              <a key={v.id} href={`/${v.id}`} aria-current={v.id === on ? "page" : undefined}>{v.label}</a>
            ))}
          </nav>
        ) : null}
        <a className={`signout ${views.length ? "" : "only-signout"}`} href="/api/auth?logout=1" title="Sign out" aria-label="Sign out"><Icon name="out" size={17} /></a>
      </div>
    </header>
  );
}

/** Money moving: colour, arrow, sign and a word, so it reads without colour too. */
export function Change({ value, pct, label, lg }: { value?: number; pct: number; label?: string; lg?: boolean }) {
  const t = tone(pct);
  return (
    <span className={`chg ${t} ${lg ? "lg" : ""}`}>
      <Icon name={t} size={lg ? 16 : 14} />
      <span className="lbl">{t === "up" ? "Up" : t === "down" ? "Down" : "Flat"}</span>
      {value !== undefined ? <span>{signed(value)}</span> : null}
      <span>{pctS(pct)}</span>
      {label ? <span className="lbl">{label}</span> : null}
    </span>
  );
}

export function Hero({ statement, value, caption, children }: { statement: React.ReactNode; value: string; caption?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section className="hero">
      <h1 className="statement">{statement}</h1>
      <div className="figure">
        <span className="big">{value}</span>
        {children}
        {caption ? <span className="cap">{caption}</span> : null}
      </div>
    </section>
  );
}

export function Strip({ cols, children }: { cols: 3 | 4; children: React.ReactNode }) {
  return <div className={`strip s${cols}`}>{children}</div>;
}
export function Fact({ k, v, children }: { k: string; v: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div>
      <div className="k">{k}</div>
      <div className="v">{v}</div>
      {children ? <div className="s">{children}</div> : null}
    </div>
  );
}

export function Section({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="sec">
      <div className="sec-h"><h2>{title}</h2>{aside ? <span className="aside">{aside}</span> : null}</div>
      {children}
    </section>
  );
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return <div className="empty"><b>{title}</b>{children ? <span>{children}</span> : null}</div>;
}

/** The one main chart: value over time, the S&P 500 on the same money, and a dashed starting line. */
export function ValueChart({ series, bench = [], base, scale = 1, label, from }: { series: Point[]; bench?: Point[]; base: number; scale?: number; label: string; from?: number }) {
  const t0raw = from ?? Math.min(...series.map((p) => p.t), ...bench.map((p) => p.t), Date.now());
  const pts = series.map((p) => ({ t: p.t, v: p.v * scale })).filter((p) => p.t >= t0raw);
  const bpts = bench.map((p) => ({ t: p.t, v: p.v * scale })).filter((p) => p.t >= t0raw);
  const b = base * scale;
  if (pts.length < 2) pts.splice(0, pts.length, { t: t0raw, v: b }, { t: Date.now(), v: pts.at(-1)?.v ?? b });
  const W = 960, H = 300, PL = 16, PR = 16, PT = 30, PB = 34;
  const vs = pts.map((p) => p.v).concat(bpts.map((p) => p.v), b);
  const min = Math.min(...vs), max = Math.max(...vs);
  const pad = (max - min) * 0.18 || b * 0.01;
  const lo = min - pad, hi = max + pad;
  const t0 = t0raw, t1 = Math.max(pts[pts.length - 1].t, bpts.at(-1)?.t ?? 0);
  const x = (t: number) => PL + ((t - t0) / (t1 - t0 || 1)) * (W - PL - PR);
  const y = (v: number) => H - PB - ((v - lo) / (hi - lo)) * (H - PT - PB);
  const path = (ps: { t: number; v: number }[]) => ps.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const d = path(pts);
  const area = `${d} L${x(pts[pts.length - 1].t).toFixed(1)},${(H - PB).toFixed(1)} L${x(pts[0].t).toFixed(1)},${(H - PB).toFixed(1)} Z`;
  const last = pts[pts.length - 1].v;
  const blast = bpts.at(-1)?.v;
  const up = last >= b;
  const color = Math.abs(last - b) < 0.5 ? "var(--text)" : up ? "var(--up)" : "var(--down)";
  const gid = `fill-${up ? "u" : "d"}`;
  const day = (t: number) => new Date(t).toLocaleDateString("en-GB", { timeZone: "America/New_York", weekday: "short", day: "numeric" });
  const ticks = [...new Set(bpts.map((p) => day(p.t)))].slice(0, 6);
  return (
    <div className="panel chart-wrap">
      <div className="legend">
        <span><i style={{ background: color }} />{label} <b className="mono">{usd(last)}</b></span>
        {blast !== undefined ? <span><i className="dash" />Same money in the S&P 500 <b className="mono">{usd(blast)}</b></span> : null}
      </div>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}: now ${usd(last)}, started at ${usd(b)}${blast !== undefined ? `; the same money in the S&P 500 would be ${usd(blast)}` : ""}`}>
        <defs>
          <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.18" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#${gid})`} />
        <line x1={PL} x2={W - PR} y1={y(b)} y2={y(b)} stroke="var(--line-strong)" strokeDasharray="4 6" />
        <text x={PL + 4} y={y(b) - 8} fontSize="13" fill="var(--text-3)" fontFamily="var(--mono)">start {usd(b)}</text>
        {bpts.length > 1 ? <path d={path(bpts)} fill="none" stroke="var(--text-3)" strokeWidth="2" strokeDasharray="6 6" strokeLinejoin="round" /> : null}
        <path d={d} fill="none" stroke={color} strokeWidth="2.75" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(pts[pts.length - 1].t)} cy={y(last)} r="5" fill={color} stroke="var(--surface)" strokeWidth="3" />
        {ticks.map((t) => { const p = bpts.find((q) => day(q.t) === t)!; return <text key={t} x={Math.min(W - PR - 30, Math.max(PL + 20, x(p.t)))} y={H - 10} fontSize="12" textAnchor="middle" fill="var(--text-3)" fontFamily="var(--mono)">{t}</text>; })}
      </svg>
    </div>
  );
}

export function NotConnected({ error }: { error: string }) {
  return (
    <div className="panel" style={{ marginTop: 40 }}>
      <Empty title="This page cannot reach the trading system right now.">
        Trading keeps running on its own schedule; this page fills in again when the connection is back. <span className="faint">({error.slice(0, 160)})</span>
      </Empty>
    </div>
  );
}

export function when(d: string | Date | null | undefined) {
  if (!d) return "—";
  return new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) + " IST";
}

/** Each hard rule with its live value. Only a real breach is red; there is no "watch" state. */
export function Scoreboard({ items }: { items: { label: string; value: string; level: "ok" | "bad" }[] }) {
  return (
    <div className="panel rows" role="table" aria-label="Rule checks">
      {items.map((i) => (
        <div className="rule" role="row" key={i.label}>
          <span className={`ico ${i.level}`} role="cell"><Icon name={i.level === "ok" ? "check" : "x"} size={18} /></span>
          <div role="cell"><div className="name">{i.label}</div><div className="val">{i.value}</div></div>
          <span className={`state ${i.level}`} role="cell">{i.level === "ok" ? "Held" : "Breach"}</span>
        </div>
      ))}
    </div>
  );
}

/** One badge: "All rules held", with the checks behind it in a drawer. */
export function RulesHeld({ ok, issues, items, note }: { ok: boolean; issues: string[]; items: { label: string; value: string; level: "ok" | "bad" }[]; note?: string | null }) {
  return (
    <div className="held">
      <div className={`verdict ${ok ? "ok" : "bad"}`}>
        <Icon name={ok ? "check" : "x"} size={20} />
        <div>{ok ? "All rules held" : "A rule needs attention"}<span>{ok ? "Checked live against the broker's records, now and for every completed trade." : issues.join("; ")}</span></div>
      </div>
      <details className="drawer">
        <summary><Icon name="chevron" size={14} />See the {items.length} checks</summary>
        <Scoreboard items={items} />
        {note ? <p className="footnote">{note}</p> : null}
      </details>
    </div>
  );
}

/** The single rules list, rendered the same way on every view. */
export function RulesList({ rules, version, compact }: { rules: { rule: string; detail?: string }[]; version: number; compact?: boolean }) {
  return (
    <div className="panel rows ruleslist">
      {(compact ? rules.slice(0, 6) : rules).map((r, i) => (
        <div key={i}><span className="n mono">{String(i + 1).padStart(2, "0")}</span><div><b>{r.rule}</b>{r.detail && !compact ? <span>{r.detail}</span> : null}</div></div>
      ))}
      <div className="faint small">Rules version {version}. Only an authenticated email from Karthik (squad_1@pg27.mesaschool.co) can change them, and never past the brief&apos;s limits.</div>
    </div>
  );
}

/** The committee's 30-second tour of the pipeline. */
export function HowItWorks() {
  const steps = [
    ["Read news", "Company news and SEC filings, every minute"],
    ["Decide", "A cheap AI screen, then a bull/bear debate and a judge"],
    ["Safety check", "Code checks every hard rule before any order"],
    ["Trade", "Paper orders on Alpaca with a stop-loss and a target"],
    ["Learn", "Sources gain or lose trust against the S&P 500"],
    ["Report", "An email to Karthik before each US open"],
  ];
  return (
    <section className="how" aria-label="How this works in 30 seconds">
      <span className="how-k">How this works in 30 seconds</span>
      <ol>{steps.map(([a, b], i) => <li key={a}><b><span className="mono">{i + 1}</span>{a}</b><span>{b}</span></li>)}</ol>
    </section>
  );
}

export function MarketBar({ status, report, health, healthy }: { status: string; report: string; health: string; healthy: boolean }) {
  return (
    <div className="marketbar">
      <span><b>US market</b> {status}</span>
      <span><b>Next report</b> {report}</span>
      <span className={`live ${healthy ? "" : "off"}`}><i />{health}</span>
    </div>
  );
}

export function ago(d: string | Date | null | undefined) {
  if (!d) return "never";
  const m = Math.round((Date.now() - new Date(d).getTime()) / 60000);
  return m < 1 ? "under a minute ago" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}
