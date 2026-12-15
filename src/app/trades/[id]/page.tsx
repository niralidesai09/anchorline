import { notFound } from "next/navigation";
import { ensureSchema, sql } from "@/lib/db";
import { usd, pctS, when, Icon, Change } from "../../ui";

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
  const passed = checks.filter((c) => c.pass).length;

  return (
    <>
      <header className="bar-top">
        <div className="inner">
          <span className="mark">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinecap="round" aria-hidden>
              <circle cx="12" cy="5" r="2.25" /><path d="M12 7.5V20M5 13a7 7 0 0 0 14 0M8.5 11h7" />
            </svg>
            Anchorline
          </span>
          <span className="paper" style={{ display: "inline" }}>PAPER · PUBLIC TRADE RECORD</span>
        </div>
      </header>
      <main className="wrap record">
        <h1><span className="ticker" style={{ fontSize: "inherit" }}>{t.symbol}</span>: {t.status === "closed" ? "bought and sold" : t.status === "open" ? "bought, still open" : String(t.status)}</h1>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
          {ret != null ? <Change lg value={Number(t.pnl)} pct={ret} label="result" /> : <span className="tag">Open</span>}
          {t.spy_return_pct != null ? <span className="muted small mono">S&P 500 {pctS(Number(t.spy_return_pct))} over the same time</span> : null}
        </div>
        <p className="prose" style={{ marginTop: 20 }}>The system bought {t.symbol} because of one specific news item. Below are the exact words it relied on, every rule it checked, and what happened.</p>

        <div className="steps">
          <section className="step">
            <span className="dot">1</span>
            <div>
              <h2>The news</h2>
              <div className="panel pad">
                <div style={{ fontWeight: 600, fontSize: 17 }}>{t.headline}</div>
                <div className="faint small" style={{ marginTop: 4 }}>{t.source_key} · published {when(t.news_published_at)}</div>
                <p style={{ margin: "12px 0 0" }}><a href={t.url} target="_blank" rel="noopener noreferrer" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>Open the original article <Icon name="external" size={14} /></a></p>
                {t.news_snapshot ? (
                  <details className="log" style={{ marginTop: 12 }}>
                    <summary>Saved copy of the article text <Icon name="chevron" size={14} /></summary>
                    <pre>{String(t.news_snapshot).slice(0, 3000)}</pre>
                  </details>
                ) : null}
              </div>
            </div>
          </section>

          <section className="step">
            <span className="dot">2</span>
            <div>
              <h2>Why the AI said buy</h2>
              <div className="panel pad" style={{ display: "grid", gap: 14 }}>
                {t.evidence_quote ? <blockquote className="quote">“{t.evidence_quote}”<small>Checked by code: these words appear in the article.</small></blockquote> : null}
                <div>{t.reason}</div>
                <div className="mono small muted">
                  {t.catalyst_type ? `${String(t.catalyst_type).replace(/_/g, " ")} · ` : ""}confidence {Math.round(Number(t.confidence) * 100)}%
                  {t.expected_move_pct != null ? ` · expected move ${pctS(Number(t.expected_move_pct))}` : ""}
                </div>
                {t.bull_case ? <details className="log"><summary>Case for <Icon name="chevron" size={14} /></summary><p className="small muted">{t.bull_case}</p></details> : null}
                {t.bear_case ? <details className="log"><summary>Case against <Icon name="chevron" size={14} /></summary><p className="small muted">{t.bear_case}</p></details> : null}
              </div>
            </div>
          </section>

          <section className="step">
            <span className="dot">3</span>
            <div>
              <h2>Rule checks before the order{checks.length ? <span className="faint small" style={{ fontWeight: 400 }}> · {passed} of {checks.length} passed</span> : null}</h2>
              <div className="panel rows">
                {checks.length ? checks.map((c) => (
                  <div className="check" key={c.name}>
                    <span className={`ico ${c.pass ? "ok" : "bad"}`}><Icon name={c.pass ? "check" : "x"} size={16} /></span>
                    <span>{c.name.replace(/_/g, " ")}</span>
                    <span className="faint small mono" style={{ textAlign: "right" }}>{c.detail || ""}</span>
                  </div>
                )) : <div className="empty"><b>No rule checks recorded.</b></div>}
              </div>
            </div>
          </section>

          <section className="step">
            <span className="dot">4</span>
            <div>
              <h2>The order and the exit</h2>
              <div className="panel pad prose" style={{ maxWidth: "none" }}>
                <p>Bought <strong>{t.qty} shares</strong>{t.entry_price != null ? <> at <span className="mono">{usd(Number(t.entry_price), 2)}</span></> : null}{t.entry_at ? <> on {when(t.entry_at)}</> : null}.</p>
                <p>Exit plan: {t.exit_plan}</p>
                {t.status === "closed" ? (
                  <p>Sold{t.exit_price != null ? <> at <span className="mono">{usd(Number(t.exit_price), 2)}</span></> : null} on {when(t.exit_at)} ({String(t.exit_reason || "").replace(/_/g, " ")}).</p>
                ) : null}
                <p className="faint small mono">Broker order reference {t.client_order_id}</p>
              </div>
            </div>
          </section>
        </div>
        <p className="note">Paper money only. Nothing here is investment advice.</p>
      </main>
    </>
  );
}
