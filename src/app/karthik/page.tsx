import { requireView } from "@/lib/session";
import { overview, tradesAll, tradeStats, skippedIdeas, trustScores, trustHistory, ruleHistory, emailLog, costByDay, systemStatus, START_EQUITY, rulesCheck } from "@/lib/dashboard";
import { Nav, Change, ValueChart, NotConnected, Scoreboard, Hero, Strip, Fact, Section, Empty, Icon, usd, signed, pctS, tone, when } from "../ui";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // room for the backup run started after the page is sent

/** Addresses of the investment head and the bot stay readable; anyone else's address found inside email text is partly hidden. */
const KEEP = new Set([process.env.KARTHIK_EMAIL || "squad_1@pg27.mesaschool.co", process.env.GMAIL_USER || ""].map((s) => s.toLowerCase()));
function maskEmails(text: string): string {
  return text.replace(/([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, (m, user: string, dom: string) =>
    KEEP.has(m.toLowerCase()) || /^(no-?reply|noreply|mailer-daemon)/i.test(user) ? m : `${user.slice(0, 2)}•••@${dom}`);
}

const EMAIL_STATE: Record<string, string> = {
  rule_change: "Rules changed", ambiguous: "Asked to clarify", rejected: "Refused", no_change: "Answered",
  unreadable: "Asked to resend", ignored_untrusted: "Ignored", stale: "Too old",
};

export default async function Karthik() {
  const role = await requireView("karthik");
  let data;
  try {
    const [ov, trades, stats, skipped, trust, trustLog, rules, emails, costs, status, check] = await Promise.all([
      overview(), tradesAll(), tradeStats(), skippedIdeas(), trustScores(), trustHistory(), ruleHistory(), emailLog(), costByDay(), systemStatus(), rulesCheck(),
    ]);
    data = { ov, trades, stats, skipped, trust, trustLog, rules, emails, costs, status, check };
  } catch (e) {
    return <><Nav role={role} on="karthik" /><main className="wrap"><NotConnected error={String((e as Error).message)} /></main></>;
  }
  const { ov, trades, stats, skipped, trust, trustLog, rules, emails, costs, status, check } = data;
  const hbAge = status.heartbeat ? (Date.now() - new Date(status.heartbeat.at).getTime()) / 60000 : Infinity;
  const healthy = hbAge < 5 && !!status.heartbeat?.ok;
  const open = trades.filter((t) => t.status === "open" || t.status === "submitted");
  const dayWord = Math.abs(ov.dayChange) < 0.5 ? "flat" : ov.dayChange > 0 ? `up ${usd(ov.dayChange)}` : `down ${usd(Math.abs(ov.dayChange))}`;
  const cfg = status.config;

  return (
    <>
      <Nav role={role} on="karthik" />
      <main className="wrap">
        <Hero
          statement={<>The portfolio is <em>{dayWord}</em> today. {open.length} {open.length === 1 ? "trade is" : "trades are"} open and {stats.closed} {stats.closed === 1 ? "is" : "are"} complete.</>}
          value={usd(ov.equity)}
          caption="Portfolio value, paper money"
        >
          <Change lg value={ov.totalChange} pct={ov.totalPct} label="since start" />
        </Hero>

        <Strip cols={4}>
          <Fact k="Today" v={signed(ov.dayChange)}><Change pct={ov.dayPct} /></Fact>
          <Fact k="Open trades" v={open.length}><span>at most {cfg.max_open_positions} at once</span></Fact>
          <Fact k="Completed trades" v={<>{stats.closed}<span className="faint" style={{ fontSize: "0.6em" }}> / 20</span></>}>
            <span>{stats.wins} made money</span>
            <div className="meter" style={{ width: "100%" }}><span style={{ width: `${Math.min(100, (stats.closed / 20) * 100)}%` }} /></div>
          </Fact>
          <Fact k="System" v={<span className={`live ${healthy ? "" : "off"}`} style={{ fontSize: "1rem" }}><i />{healthy ? "Running" : "Check"}</span>}>
            <span>Last run {when(status.heartbeat?.at)}</span>
          </Fact>
        </Strip>

        <Section title="Portfolio value over the pilot" aside="against the $100,000 start">
          <ValueChart series={ov.series} base={START_EQUITY} label="Total portfolio value (paper money)" />
        </Section>

        <Section title="Rule check" aside="read live from the broker">
          <Scoreboard items={check.board} />
        </Section>

        <Section title="Every trade" aside={`${trades.length} so far`}>
          <div className="panel rows">
            {trades.length === 0 ? (
              <Empty title="No trades yet.">The system buys only when a specific, fresh news event passes every check. Skipping is a normal answer.</Empty>
            ) : null}
            {trades.map((t) => {
              const r = t.status === "closed" ? Number(t.return_pct) : null;
              return (
                <article className="trade" key={t.id}>
                  <div className="trade-head">
                    <span className="ticker">{t.symbol}</span>
                    {r !== null ? <Change value={Number(t.pnl)} pct={r} /> : <span className="tag">{t.status === "open" ? "Open" : t.status}</span>}
                  </div>
                  <div className="headline">{t.headline}</div>
                  <div className="meta">
                    Bought {t.qty} at {t.entry_price ? usd(Number(t.entry_price), 2) : "—"} · {when(t.entry_at)}
                    {t.status === "closed" ? ` · sold at ${usd(Number(t.exit_price), 2)} · ${when(t.exit_at)} (${t.exit_reason})` : ""}
                  </div>
                  <details className="why">
                    <summary><Icon name="chevron" size={14} />Why?</summary>
                    <dl className="why-body">
                      {t.evidence_quote ? <blockquote className="quote">“{t.evidence_quote}”<small>The news said this, word for word. Checked by code.</small></blockquote> : null}
                      <div><dt>News</dt><dd><a href={t.url} target="_blank" rel="noreferrer">{t.headline}</a> <span className="faint">· {t.source_key}, {when(t.news_published_at)}</span></dd></div>
                      <div><dt>Reason</dt><dd>{t.reason}</dd></div>
                      <div><dt>Confidence and expected move</dt><dd className="mono">{Math.round(Number(t.confidence) * 100)}% · {pctS(Number(t.expected_move_pct || 0))}</dd></div>
                      <div><dt>Exit plan</dt><dd>{t.exit_plan}</dd></div>
                      <div><dt>Case for</dt><dd>{t.bull_case}</dd></div>
                      <div><dt>Case against</dt><dd>{t.bear_case}</dd></div>
                      {t.status === "closed" ? <div><dt>Result against the market</dt><dd className="mono">{pctS(Number(t.return_pct))} vs S&P 500 {pctS(Number(t.spy_return_pct))}</dd></div> : null}
                      <div><a href={`/trades/${t.id}`}>Full trace of this trade →</a></div>
                    </dl>
                  </details>
                </article>
              );
            })}
          </div>
        </Section>

        <Section title="How much each news source is trusted" aside="moves after trades close, against the S&P 500">
          <div className="panel rows">
            {trust.length === 0 ? <Empty title="Every source is at its starting trust.">Scores move only after trades close, judged against the market over the same days.</Empty> : null}
            {trust.map((s) => (
              <div className="trust" key={s.source_key}>
                <div><b>{s.source_key}</b><div className="faint small">{s.trades} trades, {s.wins} beat the market</div></div>
                <div className="meter"><span style={{ width: `${Math.min(100, (Number(s.trust) / 1.5) * 100)}%` }} /></div>
                <span className="mono" style={{ textAlign: "right" }}>{Number(s.trust).toFixed(2)}</span>
              </div>
            ))}
            {trustLog.length ? (
              <details className="log"><summary>Why the scores changed <Icon name="chevron" size={14} /></summary><ul className="small muted">{trustLog.map((c) => <li key={c.id}>{c.why}</li>)}</ul></details>
            ) : null}
          </div>
        </Section>

        <Section title="Ideas the system turned down" aside="latest first">
          <div className="panel rows">
            {skipped.length === 0 ? <Empty title="Nothing turned down yet.">Rejected news shows up here with the reason, so you can check the system is not missing good trades.</Empty> : null}
            {skipped.map((s, i) => (
              <div key={i} className="trade">
                <div className="trade-head"><span className="ticker">{s.symbol}</span></div>
                <a className="headline" href={s.url} target="_blank" rel="noreferrer">{String(s.headline).slice(0, 110)}</a>
                <div className="meta">{String(s.reject_reason || "").slice(0, 200)}</div>
              </div>
            ))}
          </div>
        </Section>

        <Section title={`Rules in force · version ${status.version}`} aside="changed only by an authenticated email from Karthik">
          <div className="panel pad prose" style={{ maxWidth: "none" }}>
            <p>
              At most <strong>{cfg.max_position_pct}%</strong> of the portfolio in one stock (buys aim for {cfg.buy_target_pct}%). Every position sold within <strong>{cfg.max_hold_days} trading days</strong>.
              Stop-loss {cfg.stop_loss_pct}%, take-profit {cfg.take_profit_pct}%. No margin, no shorting. New buys: <strong style={{ color: cfg.trading_paused ? "var(--accent)" : "var(--up)" }}>{cfg.trading_paused ? "paused" : "allowed"}</strong>.
            </p>
            {cfg.custom_instructions.length ? <p>Standing instructions: {cfg.custom_instructions.join("; ")}</p> : null}
          </div>
          <div className="panel rows" style={{ marginTop: 12 }}>
            {rules.map((r) => (
              <div key={r.version} className="trade">
                <div className="trade-head"><span className="mono">v{r.version}</span><span className="faint small">{r.changed_by} · {when(r.created_at)}</span></div>
                <div className="headline">{r.change_summary}</div>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Email the system received" aside="only squad_1 can change rules">
          <div className="panel rows">
            {emails.length === 0 ? <Empty title="No email yet.">Only an authenticated message from the investment head can change rules; everything else is logged and ignored.</Empty> : null}
            {emails.map((m, i) => (
              <div key={i} className="trade">
                <div className="trade-head">
                  <span style={{ display: "inline-flex", gap: 8, alignItems: "center", fontWeight: 600 }}>
                    <span className={`ico ${m.authenticated ? "ok" : "bad"}`}><Icon name={m.authenticated ? "check" : "x"} size={16} /></span>
                    {m.authenticated ? "Verified sender" : "Not verified"}
                  </span>
                  <span className="tag">{EMAIL_STATE[m.classification] || m.classification}</span>
                </div>
                <div style={{ fontWeight: 550 }}>{maskEmails(m.subject)}</div>
                <div className="meta">{m.from_addr} · {when(m.received_at)}</div>
                <div className="headline">{maskEmails(m.action_taken)}</div>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Running cost" aside={`daily AI cap $${process.env.DAILY_LLM_BUDGET_USD || "5"}`}>
          <div className="panel">
            {costs.length === 0 ? <Empty title="No AI calls yet.">The models run only while the US market is open and fresh news passes the free checks.</Empty> : (
              <table>
                <thead><tr><th>Day (US)</th><th className="n">AI cost</th><th className="n">Model calls</th></tr></thead>
                <tbody>
                  {costs.map((c) => <tr key={c.day}><td className="mono">{c.day}</td><td className="n">${Number(c.usd).toFixed(2)}</td><td className="n">{c.calls}</td></tr>)}
                </tbody>
              </table>
            )}
          </div>
          <p className="note" style={{ marginTop: 12 }}>Hosting, database and news feeds run on free tiers. When the AI cap is reached, new analysis stops; exits keep running.</p>
        </Section>

        <Section title="Recent runs" aside="every minute, with nobody pressing a button">
          <div className="panel rows">
            {status.runs.map((r, i) => (
              <details className="log" key={i}>
                <summary>
                  <span className="mono">{when(r.started_at)}</span>
                  <span className={`state ${r.ok === null ? "warn" : r.ok ? "ok" : "bad"}`}>{r.ok === null ? "Running" : r.ok ? "OK" : "Had errors"}</span>
                </summary>
                <pre>{maskEmails(r.summary || "")}</pre>
              </details>
            ))}
          </div>
        </Section>

        <p className="note">Paper-money pilot on Alpaca. Nothing here is investment advice.</p>
      </main>
    </>
  );
}
