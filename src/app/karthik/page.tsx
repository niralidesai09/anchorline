import { requireView } from "@/lib/session";
import { overview, tradesAll, tradeStats, skippedIdeas, trustScores, trustHistory, ruleHistory, emailLog, costByDay, systemStatus, START_EQUITY, rulesCheck } from "@/lib/dashboard";
import { Nav, Change, ValueChart, Stat, NotConnected, Scoreboard, usd, signed, pctS, tone, when, word } from "../ui";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // room for the backup run started after the page is sent

/** Addresses of the investment head and the bot stay readable; anyone else's address found inside email text is partly hidden. */
const KEEP = new Set([process.env.KARTHIK_EMAIL || "squad_1@pg27.mesaschool.co", process.env.GMAIL_USER || ""].map((s) => s.toLowerCase()));
function maskEmails(text: string): string {
  return text.replace(/([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, (m, user: string, dom: string) =>
    KEEP.has(m.toLowerCase()) || /^(no-?reply|noreply|mailer-daemon)/i.test(user) ? m : `${user.slice(0, 2)}•••@${dom}`);
}

export default async function Karthik() {
  const role = await requireView("karthik");
  let data;
  try {
    const [ov, trades, stats, skipped, trust, trustLog, rules, emails, costs, status, check] = await Promise.all([
      overview(), tradesAll(), tradeStats(), skippedIdeas(), trustScores(), trustHistory(), ruleHistory(), emailLog(), costByDay(), systemStatus(), rulesCheck(),
    ]);
    data = { ov, trades, stats, skipped, trust, trustLog, rules, emails, costs, status, check };
  } catch (e) {
    return <main className="wrap"><Nav role={role} on="karthik" /><NotConnected error={String((e as Error).message)} /></main>;
  }
  const { ov, trades, stats, skipped, trust, trustLog, rules, emails, costs, status, check } = data;
  const hbAge = status.heartbeat ? (Date.now() - new Date(status.heartbeat.at).getTime()) / 60000 : Infinity;
  const healthy = hbAge < 5 && status.heartbeat?.ok;
  const open = trades.filter((t) => t.status === "open" || t.status === "submitted");

  return (
    <main className="wrap">
      <Nav role={role} on="karthik" />
      <p className="lede">
        The portfolio is {word(ov.dayChange)} {usd(Math.abs(ov.dayChange))} today. {open.length} {open.length === 1 ? "trade is" : "trades are"} open and {stats.closed} {stats.closed === 1 ? "is" : "are"} complete.
      </p>

      <div className="grid g4">
        <Stat k="Portfolio value" v={usd(ov.equity)}><Change value={ov.totalChange} pct={ov.totalPct} label="since start" /></Stat>
        <Stat k="Today" v={signed(ov.dayChange)}><Change pct={ov.dayPct} /></Stat>
        <Stat k="Completed trades (goal: 20)" v={`${stats.closed}`}><span className="muted small">{stats.wins} made money</span></Stat>
        <Stat k="System" v={healthy ? "Running" : "Check"} small>
          <span className={`pill ${healthy ? "up" : "down"}`}>{healthy ? "● Healthy" : "● No recent run"}</span>
          <div className="muted small">Last run {when(status.heartbeat?.at)}</div>
        </Stat>
      </div>

      <h2>Rule check</h2>
      <Scoreboard items={check.board} />

      <h2>Portfolio value over the pilot</h2>
      <ValueChart series={ov.series} base={START_EQUITY} label="Total portfolio value (paper money)" />

      <h2>Every trade</h2>
      <div className="list">
        {trades.length === 0 ? <div className="card muted">No trades yet. The system only buys when a specific, fresh news event passes every check.</div> : null}
        {trades.map((t) => {
          const r = t.status === "closed" ? Number(t.return_pct) : null;
          return (
            <div className="card" key={t.id}>
              <div className="row">
                <span className="sym">{t.symbol}</span>
                {r !== null ? <span className={`pill ${tone(r)}`}>{r > 0 ? "▲ Gain" : r < 0 ? "▼ Loss" : "Flat"} {signed(Number(t.pnl))} ({pctS(r)})</span> : <span className="pill neutral">Open</span>}
              </div>
              <div className="small muted">
                Bought {t.qty} at {t.entry_price ? usd(Number(t.entry_price), 2) : "—"} on {when(t.entry_at)}
                {t.status === "closed" ? ` · Sold at ${usd(Number(t.exit_price), 2)} on ${when(t.exit_at)} (${t.exit_reason})` : ""}
              </div>
              <details>
                <summary>Why?</summary>
                <div className="why small">
                  <p><b>News:</b> <a href={t.url} target="_blank" rel="noreferrer">{t.headline}</a> <span className="muted">({t.source_key}, {when(t.news_published_at)})</span></p>
                  {t.evidence_quote ? <p><b>The news said:</b> “{t.evidence_quote}”</p> : null}
                  <p><b>Reason:</b> {t.reason}</p>
                  <p><b>Confidence:</b> {Math.round(Number(t.confidence) * 100)}% · <b>Expected move:</b> {pctS(Number(t.expected_move_pct || 0))}</p>
                  <p><b>Exit plan:</b> {t.exit_plan}</p>
                  <p><b>For:</b> {t.bull_case}</p>
                  <p><b>Against:</b> {t.bear_case}</p>
                  {t.status === "closed" ? <p><b>Result vs market:</b> {pctS(Number(t.return_pct))} vs S&P 500 {pctS(Number(t.spy_return_pct))}</p> : null}
                  <p><a href={`/trades/${t.id}`}>Full public record of this trade →</a></p>
                </div>
              </details>
            </div>
          );
        })}
      </div>

      <h2>News sources and how much the system trusts them</h2>
      <div className="card">
        {trust.length === 0 ? <p className="muted small">Every source starts at its default trust. Scores move after trades close, compared with the S&P 500 over the same days.</p> : null}
        <table>
          <tbody>
            {trust.map((s) => (
              <tr key={s.source_key}>
                <td><b>{s.source_key}</b><div className="muted small">{s.trades} trades, {s.wins} beat the market</div></td>
                <td style={{ width: "45%" }}><div className="bar"><span style={{ width: `${(Number(s.trust) / 1.5) * 100}%` }} /></div></td>
                <td>{Number(s.trust).toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {trustLog.length ? (
          <details><summary>Why the scores changed</summary><ul className="small">{trustLog.map((c) => <li key={c.id}>{c.why}</li>)}</ul></details>
        ) : null}
      </div>

      <h2>Ideas the system turned down</h2>
      <div className="card">
        {skipped.length === 0 ? <p className="muted small">None yet.</p> : null}
        <table><tbody>
          {skipped.map((s, i) => (
            <tr key={i}><td><b>{s.symbol}</b></td><td className="small"><a href={s.url} target="_blank" rel="noreferrer">{String(s.headline).slice(0, 90)}</a><div className="muted">{String(s.reject_reason || "").slice(0, 180)}</div></td></tr>
          ))}
        </tbody></table>
      </div>

      <h2>Rules in force (version {status.version})</h2>
      <div className="card small">
        <p>Max {status.config.max_position_pct}% of the portfolio per stock (buys aim for {status.config.buy_target_pct}%). Every position sold within {status.config.max_hold_days} trading days. Stop-loss {status.config.stop_loss_pct}%, take-profit {status.config.take_profit_pct}%. No margin, no shorting. New buys: <b>{status.config.trading_paused ? "PAUSED" : "allowed"}</b>.</p>
        {status.config.custom_instructions.length ? <p>Standing instructions: {status.config.custom_instructions.join("; ")}</p> : null}
        <table><tbody>
          {rules.map((r) => <tr key={r.version}><td>v{r.version}</td><td>{r.change_summary}<div className="muted">{r.changed_by} · {when(r.created_at)}</div></td></tr>)}
        </tbody></table>
      </div>

      <h2>Email the system received</h2>
      <div className="card small">
        {emails.length === 0 ? <p className="muted">No emails yet. Only an authenticated message from the investment head can change rules; everything else is logged and ignored.</p> : null}
        <table><tbody>
          {emails.map((m, i) => (
            <tr key={i}><td>{m.authenticated ? "✔ Verified" : "✖ Not verified"}</td><td><b>{maskEmails(m.subject)}</b><div className="muted">{m.from_addr} · {when(m.received_at)} · {m.classification}</div><div>{maskEmails(m.action_taken)}</div></td></tr>
          ))}
        </tbody></table>
      </div>

      <h2>Cost of running the system</h2>
      <div className="card small">
        <table><thead><tr><th>Day (US)</th><th>AI cost</th><th>Model calls</th></tr></thead><tbody>
          {costs.map((c) => <tr key={c.day}><td>{c.day}</td><td>${Number(c.usd).toFixed(2)}</td><td>{c.calls}</td></tr>)}
        </tbody></table>
        {costs.length === 0 ? <p className="muted">No AI calls yet. The models only run while the US market is open and fresh news passes the free checks.</p> : null}
        <p className="muted">Hosting, database and news feeds run on free tiers. A daily AI budget cap stops new analysis (not exits) if reached.</p>
      </div>

      <h2>Recent runs</h2>
      <div className="card small">
        {status.runs.map((r, i) => (
          <details key={i}><summary>{when(r.started_at)} · {r.ok === null ? "running…" : r.ok ? "ok" : "had errors"}</summary><pre style={{ whiteSpace: "pre-wrap" }}>{maskEmails(r.summary || "")}</pre></details>
        ))}
      </div>
      <p className="note">Paper-money pilot on Alpaca. Nothing here is investment advice.</p>
    </main>
  );
}
