import { notFound } from "next/navigation";
import { ensureSchema, sql } from "@/lib/db";
import { usd, pctS, when } from "../../ui";

export const dynamic = "force-dynamic";

// Public, read-only trace of one trade, so anyone following a report link can check the reason.
// It shows only the trade's own record: no family data, email addresses, keys or internal logs.
export default async function TradeTrace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^anc-[a-f0-9]{8,40}$/.test(id)) notFound();
  await ensureSchema();
  const rows = await sql()`select * from trades where id = ${id}`;
  if (!rows.length) notFound();
  const t = rows[0];
  const checks = Array.isArray(t.gate_checks) ? (t.gate_checks as { name: string; pass: boolean; detail?: string }[]) : [];
  const ret = t.return_pct == null ? null : Number(t.return_pct);

  return (
    <main className="wrap">
      <p className="muted small">Anchorline pilot · PAPER TRADING · public trade record</p>
      <h1>
        {t.symbol}: {t.status === "closed" ? "bought and sold" : t.status === "open" ? "bought, still open" : t.status}
      </h1>
      <p className="lede">
        The system bought {t.symbol} because of one specific news item, shown below with the exact words it relied on.
        {ret != null && ` It closed ${ret >= 0 ? "up" : "down"} ${pctS(ret)}.`}
      </p>

      <h2>1. The news</h2>
      <div className="card">
        <div><strong>{t.headline}</strong></div>
        <div className="muted small">Source: {t.source_key} · published {when(t.news_published_at)}</div>
        <div style={{ marginTop: 8 }}><a href={t.url} target="_blank" rel="noopener noreferrer">Open the original article ↗</a></div>
        {t.news_snapshot && (
          <details style={{ marginTop: 8 }}>
            <summary>Saved copy of the article text</summary>
            <p className="small" style={{ whiteSpace: "pre-wrap" }}>{String(t.news_snapshot).slice(0, 3000)}</p>
          </details>
        )}
      </div>

      <h2>2. Why the AI said buy</h2>
      <div className="card">
        {t.evidence_quote && (
          <blockquote style={{ margin: "0 0 8px", padding: "10px 12px", background: "#F0FDFA", borderRadius: 8, fontStyle: "italic" }}>
            “{t.evidence_quote}”<div className="muted small">Checked by code: these words appear in the article.</div>
          </blockquote>
        )}
        <p>{t.reason}</p>
        <p className="small">
          {t.catalyst_type && <>Type of news: {String(t.catalyst_type).replace(/_/g, " ")} · </>}
          Confidence {Math.round(Number(t.confidence) * 100)}%
          {t.expected_move_pct != null && <> · expected move {pctS(Number(t.expected_move_pct))}</>}
        </p>
        {t.bull_case && <details><summary>Case for</summary><p className="small">{t.bull_case}</p></details>}
        {t.bear_case && <details><summary>Case against</summary><p className="small">{t.bear_case}</p></details>}
      </div>

      <h2>3. Rule checks before the order</h2>
      <div className="card">
        {checks.length ? (
          <table className="table" aria-label="Rule checks">
            <tbody>
              {checks.map((c) => (
                <tr key={c.name}><td>{c.pass ? "✔" : "✖"}</td><td>{c.name.replace(/_/g, " ")}</td><td className="muted small">{c.detail || ""}</td></tr>
              ))}
            </tbody>
          </table>
        ) : <p className="muted">No rule checks recorded.</p>}
      </div>

      <h2>4. The order and the exit</h2>
      <div className="card">
        <p>Bought {t.qty} shares{t.entry_price != null && <> at {usd(Number(t.entry_price), 2)}</>} {t.entry_at && <>on {when(t.entry_at)}</>}.</p>
        <p className="small">Exit plan: {t.exit_plan}</p>
        {t.status === "closed" && (
          <p>
            Sold{t.exit_price != null && <> at {usd(Number(t.exit_price), 2)}</>} on {when(t.exit_at)} ({String(t.exit_reason || "").replace(/_/g, " ")}).
            {" "}Result: <span className={`pill ${Number(t.pnl) >= 0 ? "up" : "down"}`}>{Number(t.pnl) >= 0 ? "▲" : "▼"} {usd(Number(t.pnl))} ({pctS(Number(t.return_pct))})</span>
            {t.spy_return_pct != null && <> vs S&P 500 {pctS(Number(t.spy_return_pct))} over the same time.</>}
          </p>
        )}
        <p className="muted small">Broker order reference: {t.client_order_id}</p>
      </div>
      <p className="note">Paper money only. Nothing here is investment advice.</p>
    </main>
  );
}
