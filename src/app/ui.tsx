import type { Role } from "@/lib/session";
import type { Point } from "@/lib/dashboard";

export const usd = (n: number, digits = 0) =>
  `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
export const signed = (n: number, digits = 0) => `${n > 0 ? "+" : n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: digits })}`;
export const pctS = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(2)}%`;
export const tone = (n: number) => (n > 0 ? "up" : n < 0 ? "down" : "neutral");
export const word = (n: number) => (n > 0 ? "up" : n < 0 ? "down" : "flat");

export function Change({ value, pct, label }: { value?: number; pct: number; label?: string }) {
  return (
    <span className={`pill ${tone(pct)}`}>
      {pct > 0 ? "▲ Up" : pct < 0 ? "▼ Down" : "Flat"} {value !== undefined ? `${signed(value)} ` : ""}({pctS(pct)}){label ? ` ${label}` : ""}
    </span>
  );
}

export function Nav({ role, on }: { role: Role; on: Role }) {
  const views: { id: Role; label: string }[] =
    role === "karthik"
      ? [{ id: "karthik", label: "Full view" }, { id: "family", label: "Family view" }, { id: "anand", label: "Summary" }]
      : [];
  return (
    <div className="top">
      <span className="brand">Anchorline · News pilot</span>
      <div className="nav">
        {views.map((v) => (
          <a key={v.id} href={`/${v.id}`} className={v.id === on ? "on" : ""}>{v.label}</a>
        ))}
        <a href="/api/auth?logout=1">Sign out</a>
      </div>
    </div>
  );
}

/** One line chart: portfolio value over time, with a dashed $100,000 starting line. */
export function ValueChart({ series, base, scale = 1, label }: { series: Point[]; base: number; scale?: number; label: string }) {
  const pts = series.map((p) => ({ t: p.t, v: p.v * scale }));
  const b = base * scale;
  if (pts.length < 2) return <div className="card muted small">The chart fills in once the pilot has traded for a few hours.</div>;
  const W = 800, H = 240, P = 28;
  const vs = pts.map((p) => p.v).concat(b);
  const min = Math.min(...vs), max = Math.max(...vs);
  const pad = (max - min) * 0.15 || b * 0.005;
  const lo = min - pad, hi = max + pad;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const x = (t: number) => P + ((t - t0) / (t1 - t0 || 1)) * (W - 2 * P);
  const y = (v: number) => H - P - ((v - lo) / (hi - lo)) * (H - 2 * P);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1].v;
  const color = last >= b ? "var(--up)" : "var(--down)";
  return (
    <div className="card">
      <div className="k">{label}</div>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        <line x1={P} x2={W - P} y1={y(b)} y2={y(b)} stroke="#c3c8d0" strokeDasharray="5 5" />
        <text x={P} y={y(b) - 6} fontSize="13" fill="#5d6673">Start {usd(b)}</text>
        <path d={d} fill="none" stroke={color} strokeWidth="3" strokeLinejoin="round" />
        <circle cx={x(pts[pts.length - 1].t)} cy={y(last)} r="5" fill={color} />
        <text x={W - P} y={y(last) - 10} fontSize="14" fontWeight="700" textAnchor="end" fill={color}>{usd(last)}</text>
      </svg>
    </div>
  );
}

export function Stat({ k, v, children, small }: { k: string; v: React.ReactNode; children?: React.ReactNode; small?: boolean }) {
  return (
    <div className="card">
      <div className="k">{k}</div>
      <div className={`v ${small ? "sm" : ""}`}>{v}</div>
      {children ? <div style={{ marginTop: 6 }}>{children}</div> : null}
    </div>
  );
}

export function NotConnected({ error }: { error: string }) {
  return (
    <div className="card">
      <b>The dashboard cannot reach the trading system right now.</b>
      <p className="muted small">The automatic trading keeps running on its own schedule; this page will fill in when the connection is back.</p>
      <p className="small muted">Detail: {error.slice(0, 200)}</p>
    </div>
  );
}

export function when(d: string | Date | null | undefined) {
  if (!d) return "—";
  return new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) + " IST";
}

/** Compliance scoreboard: each hard rule with a labelled status pill. */
export function Scoreboard({ items }: { items: { label: string; value: string; level: "ok" | "warn" | "bad" }[] }) {
  const word = { ok: "✔ OK", warn: "• Watch", bad: "✖ Breach" } as const;
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <table className="table" aria-label="Rule compliance scoreboard">
        <tbody>
          {items.map((i) => (
            <tr key={i.label}>
              <td>{i.label}</td>
              <td>{i.value}</td>
              <td><span className={`badge ${i.level === "ok" ? "ok" : i.level === "bad" ? "bad" : "warn"}`}>{word[i.level]}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
