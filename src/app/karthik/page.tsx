import { requireView } from "@/lib/session";
import {
  overview, tradesAll, tradeStats, decisionsLog, quietSummary, pace, marketStrip, trustBoard, ruleHistory, inboxSummary, reportsLog,
  costSummary, systemStatus, START_EQUITY, rulesCheck,
} from "@/lib/dashboard";
import { marketState, tradingDays, dayIndex, etParts } from "@/lib/market";
import { rulesList } from "@/lib/config";
import { KARTHIK_EMAIL } from "@/lib/env";
import { CATEGORY_WORDS } from "@/lib/decisions";
import {
  Nav, Change, ValueChart, NotConnected, Hero, Strip, Fact, Section, Empty, Icon, RulesHeld, RulesList, HowItWorks, MarketBar,
  usd, signed, pctS, when, ago,
} from "../ui";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // room for the backup run started after the page is sent

/** Only the investment head's address stays readable; any other address is removed entirely. */
const KARTHIK = (process.env.KARTHIK_EMAIL || "squad_1@pg27.mesaschool.co").toLowerCase();
function hideEmails(text: string): string {
  return text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => (m.toLowerCase() === KARTHIK ? m : "(another sender)"));
}

const EMAIL_STATE: Record<string, string> = {
  rule_change: "Rules changed", ambiguous: "Asked to clarify", rejected: "Refused", no_change: "Answered",
  unreadable: "Asked to resend", stale: "Too old to act on",
};

export default async function Karthik({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const role = await requireView("karthik");
  const { q = "" } = await searchParams;
  let data;
  try {
    const [ov, trades, stats, decisions, trust, rules, inbox, reports, status, check, ms, days] = await Promise.all([
      overview(), tradesAll(), tradeStats(), decisionsLog(q), trustBoard(), ruleHistory(), inboxSummary(), reportsLog(), systemStatus(), rulesCheck(), marketState(), tradingDays(),
    ]);
    const [quiet, cost] = await Promise.all([quietSummary(ms), costSummary(stats.closed)]);
    data = { ov, trades, stats, decisions, trust, rules, inbox, reports, status, check, ms, days, quiet, cost };
  } catch (e) {
    return <><Nav role={role} on="karthik" /><main className="wrap"><NotConnected error={String((e as Error).message)} /></main></>;
  }
  const { ov, trades, stats, decisions, trust, rules, inbox, reports, status, check, ms, days, quiet, cost } = data;
  const cfg = status.config;
  const hbAge = status.heartbeat ? (Date.now() - new Date(status.heartbeat.at).getTime()) / 60000 : Infinity;
  const healthy = hbAge < 5 && !!status.heartbeat?.ok;
  const open = trades.filter((t) => t.status === "open" || t.status === "submitted");
  const p = pace(stats.closed, open.length, ms);
  const mk = marketStrip(ms);
  const dayWord = Math.abs(ov.dayChange) < 0.5 ? "flat" : ov.dayChange > 0 ? `up ${usd(ov.dayChange)}` : `down ${usd(Math.abs(ov.dayChange))}`;
  const boughtThisSession = trades.filter((t) => t.entry_at && etParts(new Date(t.entry_at)).date === ms.sessionDate).length;
  const heldDays = (t: (typeof trades)[number]) => {
    if (t.entry_day_index == null) return null;
    const end = t.status === "closed" && t.exit_at ? dayIndex(days, etParts(new Date(t.exit_at)).date) : ms.todayIndex;
    return end >= 0 ? end - Number(t.entry_day_index) + 1 : null;
  };
  const maxBar = Math.max(1, ...quiet.reasons.map((r) => r.n));

  return (
    <>
      <Nav role={role} on="karthik" />
      <main className="wrap">
        <HowItWorks />
        <MarketBar status={mk.status} report={mk.report} healthy={healthy}
          health={`${healthy ? "Running" : "Check the system"}. Last run ${ago(status.heartbeat?.at)}. ${status.errors24} ${status.errors24 === 1 ? "error" : "errors"} in 24 hours.`} />

        <Hero
          statement={<>The portfolio is <em>{dayWord}</em> today. {open.length} {open.length === 1 ? "trade is" : "trades are"} open and {stats.closed} {stats.closed === 1 ? "is" : "are"} complete.</>}
          value={usd(ov.equity)}
          caption="Portfolio value, paper money (US dollars)"
        >
          <Change lg value={ov.totalChange} pct={ov.totalPct} label="since the 14 Dec start" />
        </Hero>

        <Strip cols={4}>
          <Fact k="Today" v={signed(ov.dayChange)}><Change pct={ov.dayPct} /></Fact>
          <Fact k="Open trades" v={<>{open.length}<span className="faint" style={{ fontSize: "0.6em" }}> / {cfg.max_open_positions}</span></>}><span>about {cfg.buy_target_pct}% of the money each</span></Fact>
          <Fact k="Completed trades" v={<>{stats.closed}<span className="faint" style={{ fontSize: "0.6em" }}> / 20</span></>}>
            <span>{stats.wins} made money</span>
            <div className="meter" style={{ width: "100%" }}><span style={{ width: `${Math.min(100, (stats.closed / 20) * 100)}%` }} /></div>
          </Fact>
          <Fact k="Rules in force" v={`v${status.version}`}><span>{cfg.sell_everything ? "selling everything" : cfg.trading_paused ? "new buys paused" : "new buys allowed"}</span></Fact>
        </Strip>
        <p className="pace">
          {p.done ? <><b>20 completed trades reached.</b> The system keeps trading only on good news until the window closes.</>
            : p.left ? <>Pace: <b>needs {p.need} more completed {p.need === 1 ? "trade" : "trades"} in {p.left} {p.left === 1 ? "session" : "sessions"}</b> (about {p.perSession} a session). {open.length ? `${open.length} open ${open.length === 1 ? "trade" : "trades"} will count once sold. ` : ""}A weak trade is never forced to make the number.</>
            : <>The pilot window has ended with <b>{stats.closed} completed trades</b>.</>}
        </p>

        {boughtThisSession === 0 ? (
          <Section title="Why quiet" aside={`US session of ${quiet.date}, from the decisions log`}>
            <div className="panel pad quiet">
              <h3>{quiet.total ? quiet.sentence : "Nothing has been screened for this session yet."}</h3>
              <p>
                {quiet.total ? "Every news item the system looked at, and the furthest it got. Skipping is a normal answer: a trade without a good reason is worse than no trade."
                  : `The AI screen starts 45 minutes before the US open. ${quiet.waiting} company news ${quiet.waiting === 1 ? "item is" : "items are"} read and waiting for it.`}
              </p>
              {quiet.reasons.length ? (
                <div className="funnel">
                  {quiet.reasons.slice(0, 8).map((r) => (
                    <div className="bar-row" key={r.category}><span>{r.words}</span><span className="n">{r.n}</span><span className="track"><span style={{ width: `${(r.n / maxBar) * 100}%` }} /></span></div>
                  ))}
                </div>
              ) : null}
            </div>
          </Section>
        ) : null}

        <Section title="Portfolio value against the S&P 500" aside="since the first pilot session, 14 Dec">
          <ValueChart series={ov.series} bench={ov.spySeries} base={START_EQUITY} label="Pilot portfolio" from={ov.startMs} />
        </Section>

        <Section title="Every trade" aside={`${trades.length} so far · times in IST`}>
          <div className="panel">
            {trades.length === 0 ? (
              <Empty title="No trades yet.">The system buys only when a specific, fresh news event passes every check. The decisions log below shows every item it looked at and why it did not buy.</Empty>
            ) : (
              <table className="trades">
                <thead><tr><th>Stock</th><th>Side</th><th className="n">Entry</th><th className="n">Exit</th><th className="n">Size</th><th className="n">Result</th><th className="n">vs S&P 500</th><th className="n">Days held</th><th>Exit reason</th></tr></thead>
                {trades.map((t) => {
                  const closed = t.status === "closed";
                  const r = closed ? Number(t.return_pct) : null;
                  const held = heldDays(t);
                  const newsLag = t.entry_at ? Math.round((new Date(t.entry_at).getTime() - new Date(t.news_published_at).getTime()) / 60000) : null;
                  return (
                    <tbody key={t.id}>
                      <tr className="main">
                        <td className="t" data-label="Stock"><b className="ticker">{t.symbol}</b></td>
                        <td data-label="Side">Buy, then sell</td>
                        <td className="n" data-label="Entry">{t.entry_price ? usd(Number(t.entry_price), 2) : "pending"}</td>
                        <td className="n" data-label="Exit">{closed ? usd(Number(t.exit_price), 2) : "open"}</td>
                        <td className="n" data-label="Size">{t.entry_price ? usd(Number(t.qty) * Number(t.entry_price)) : `${t.qty} sh`}</td>
                        <td className="n" data-label="Result">{r !== null ? <Change value={Number(t.pnl)} pct={r} /> : "—"}</td>
                        <td className="n" data-label="vs S&P 500">{closed ? `${pctS(Number(t.excess_return_pct))} pts` : "—"}</td>
                        <td className="n" data-label="Days held">{held ? `${held} of ${cfg.max_hold_days}` : "—"}</td>
                        <td className="t" data-label="Exit reason">{closed ? t.exit_reason : t.status === "open" ? `target ${usd(Number(t.take_profit_price), 2)} · stop ${usd(Number(t.stop_price), 2)}` : t.status}</td>
                      </tr>
                      <tr className="why-row"><td colSpan={9} className="t">
                        <details className="why">
                          <summary><Icon name="chevron" size={14} />Why {t.symbol}?</summary>
                          <dl className="why-body">
                            {t.evidence_quote ? <blockquote className="quote">“{t.evidence_quote}”<small>The news said this, word for word. Checked by code.</small></blockquote> : null}
                            <div><dt>News</dt><dd><a href={t.url} target="_blank" rel="noreferrer">{t.headline} <Icon name="external" size={13} /></a></dd></div>
                            <div><dt>Source and its trust at the time</dt><dd>{t.source_key} · trust {t.source_trust_at_entry != null ? Math.round(Number(t.source_trust_at_entry) * 100) : "—"}</dd></div>
                            <div><dt>News time vs trade time</dt><dd className="mono">{when(t.news_published_at)} → {when(t.entry_at)}{newsLag !== null ? ` (${newsLag} min later)` : ""}</dd></div>
                            <div><dt>Reason</dt><dd>{t.reason}</dd></div>
                            <div><dt>Case for</dt><dd className="clamp2">{t.bull_case}</dd></div>
                            <div><dt>Case against</dt><dd className="clamp2">{t.bear_case}</dd></div>
                            <div><dt>What happened afterwards</dt><dd>{closed
                              ? `Sold ${when(t.exit_at)} at ${usd(Number(t.exit_price), 2)} (${t.exit_reason}): ${pctS(Number(t.return_pct))} against the S&P 500's ${pctS(Number(t.spy_return_pct))} over the same time.`
                              : `Still open, day ${held ?? 1} of at most ${cfg.max_hold_days}. ${t.exit_plan}`}</dd></div>
                            <div><a href={`/trades/${t.id}`}>Full trace of this trade →</a></div>
                          </dl>
                        </details>
                      </td></tr>
                    </tbody>
                  );
                })}
              </table>
            )}
          </div>
        </Section>

        <Section title="Rule check" aside="read live from the broker">
          <RulesHeld ok={check.ok} issues={check.issues} items={check.board} note={check.broker} />
        </Section>

        <Section title={`Rules in force · version ${status.version}`} aside="one list, shown on every view and in every email">
          <RulesList rules={rulesList(cfg)} version={status.version} />
          <details className="drawer" style={{ marginTop: 10 }}>
            <summary><Icon name="chevron" size={14} />Version history ({rules.length})</summary>
            <div className="panel rows">
              {rules.map((r) => (
                <div key={r.version} className="trade">
                  <div className="trade-head"><span className="mono">v{r.version}</span><span className="faint small">{r.changed_by === KARTHIK_EMAIL ? "Karthik by email" : r.changed_by} · {when(r.created_at)}</span></div>
                  <div className="headline">{r.change_summary}</div>
                </div>
              ))}
            </div>
          </details>
        </Section>

        <Section title="Decisions log" aside="every news item reviewed, newest first">
          <form className="search" action="/karthik#decisions" method="get" role="search">
            <input type="search" name="q" defaultValue={q} placeholder="Search a ticker, source or reason (e.g. stale)" aria-label="Search the decisions log" />
            <button type="submit">Search</button>
          </form>
          <div className="panel rows" id="decisions">
            {decisions.length === 0 ? <Empty title={q ? `Nothing matches “${q}”.` : "No decisions yet."}>{q ? "Try a ticker, a source such as sec:8-K, or a reason such as duplicate." : "Every item the system screens shows here with its outcome and a one-line reason."}</Empty> : null}
            {decisions.map((d) => (
              <div key={d.id} className="trade">
                <div className="trade-head">
                  <span style={{ display: "inline-flex", gap: 10, alignItems: "center" }}><span className="ticker">{d.symbol}</span><span className={`pill ${d.outcome}`}>{d.outcome === "bought" ? "Bought" : d.outcome === "blocked" ? "Blocked" : "Skipped"} · {CATEGORY_WORDS[d.category] ? d.category.replace(/_/g, " ") : d.category}</span></span>
                  <span className="faint small">{d.source_key} · news {when(d.published_at)}</span>
                </div>
                <a className="headline" href={d.url} target="_blank" rel="noreferrer">{String(d.headline).slice(0, 140)}</a>
                <div className="meta">{d.reason}</div>
              </div>
            ))}
          </div>
        </Section>

        <Section title="How much each news source is trusted" aside="out of 150; moves after trades close, judged against the S&P 500">
          <div className="panel rows">
            {trust.length === 0 ? <Empty title="No sources read yet." /> : null}
            {trust.map((s) => (
              <div className="trust" key={s.source}>
                <div>
                  <b>{s.source}</b>
                  <div className="faint small">{s.change ? `${s.change.from} → ${s.change.to}: ${s.change.why}` : `starting score · ${s.items} items read in 5 days · no completed trades yet`}</div>
                </div>
                <div className="meter"><span style={{ width: `${Math.min(100, (s.trust / 150) * 100)}%` }} /></div>
                <span className="mono" style={{ textAlign: "right" }}>{s.trust}</span>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Karthik's emails" aside={`only ${KARTHIK_EMAIL} can change rules`}>
          <div className="panel rows">
            {inbox.karthik.length === 0 ? <Empty title="No email from Karthik yet.">An authenticated message from {KARTHIK_EMAIL} changes the rules within a minute, and a confirmation goes back.</Empty> : null}
            {inbox.karthik.map((m) => (
              <div key={m.message_id} className="mail">
                <div className="trade-head"><b>{m.subject}</b><span className="tag">{EMAIL_STATE[m.classification] || m.classification}</span></div>
                <div className="meta">Received {when(m.received_at)} · verified sender</div>
                <div><span className="faint small">What the system understood: </span>{m.understood || m.action_taken}</div>
                {m.rules_before != null ? (
                  <div className="diff">
                    <span>Rules v{m.rules_before} → v{m.rules_after}</span>
                    {(Array.isArray(m.diff) ? (m.diff as string[]) : []).map((d, i) => <span key={i}>{d}</span>)}
                    {m.rules_before === m.rules_after ? <span>(no rule changed)</span> : null}
                  </div>
                ) : null}
                {m.reply_text ? (
                  <details className="drawer"><summary><Icon name="chevron" size={14} />Reply {m.reply_sent ? "sent" : "NOT sent"}</summary><pre>{hideEmails(m.reply_text)}</pre></details>
                ) : null}
              </div>
            ))}
            <div className="faint small">
              {inbox.others} other {inbox.others === 1 ? "email" : "emails"} ignored (not from the allowed sender).
              {inbox.spoofed ? ` ${inbox.spoofed} ${inbox.spoofed === 1 ? "email used" : "emails used"} Karthik's address but failed the authentication check, so ${inbox.spoofed === 1 ? "it was" : "they were"} ignored too.` : ""}
            </div>
          </div>
        </Section>

        <Section title="Reports sent" aside={`to ${KARTHIK_EMAIL}, 7:30 pm IST before each US open`}>
          <div className="panel rows">
            {reports.length === 0 ? <Empty title="No report sent yet.">The first goes out at {mk.report}. Quiet days get a report too, saying why nothing was done.</Empty> : null}
            {reports.map((r) => (
              <div key={r.report_date} className="mail">
                <div className="trade-head">
                  <b>{r.report_date === "2099-01-01" ? "Final summary" : `US session ${r.report_date}`}</b>
                  <span className={`state ${r.sent_at ? "ok" : "bad"}`}>{r.sent_at ? "Delivered to Gmail" : `Not sent (${r.attempts} ${r.attempts === 1 ? "try" : "tries"})`}</span>
                </div>
                <div className="meta">{r.sent_at ? `Sent ${when(r.sent_at)}` : "Not sent"} · to {r.recipient || KARTHIK_EMAIL} · “{r.subject}”{r.last_error ? ` · error: ${hideEmails(String(r.last_error)).slice(0, 120)}` : ""}</div>
                {r.body ? <details className="drawer"><summary><Icon name="chevron" size={14} />Open this email</summary><pre>{hideEmails(r.body)}</pre></details> : null}
              </div>
            ))}
          </div>
        </Section>

        <Section title="Running cost" aside="AI only, in US dollars; days are US trading dates (ET)">
          <div className="panel pad">
            <div className="kv">
              <div><div className="k">Today (US date {ms.etDate})</div><div className="v">${cost.today.toFixed(2)}</div></div>
              <div><div className="k">Whole pilot so far</div><div className="v">${cost.total.toFixed(2)}</div></div>
              <div><div className="k">Per completed trade</div><div className="v">{cost.perTrade !== null ? `$${cost.perTrade.toFixed(2)}` : "—"}</div></div>
              <div><div className="k">Daily cap</div><div className="v">${cost.cap.toFixed(2)}</div></div>
            </div>
            {cost.stages.length ? <p className="small muted" style={{ margin: "16px 0 0" }}>Most spent on: <b>{cost.stages[0].stage}</b> (${cost.stages[0].usd.toFixed(2)}, {cost.stages[0].calls} calls). {cost.stages.slice(1).map((s) => `${s.stage} $${s.usd.toFixed(2)}`).join(" · ")}</p> : null}
            <p className="small faint" style={{ margin: "10px 0 0" }}>Hosting, database and news feeds run on free tiers. At the daily cap new analysis stops; sales keep running.</p>
          </div>
        </Section>

        <Section title="System health" aside="runs every minute, with nobody pressing a button">
          <div className="panel pad">
            <span className={`live ${healthy ? "" : "off"}`}><i />{healthy ? "Running" : "Check the system"}. Last run {ago(status.heartbeat?.at)}. {status.runs24} runs and {status.errors24} {status.errors24 === 1 ? "error" : "errors"} in the last 24 hours.</span>
            <details className="drawer" style={{ marginTop: 8 }}>
              <summary><Icon name="chevron" size={14} />Show the run log</summary>
              <div className="rows">
                {status.runs.map((r, i) => (
                  <details className="log" key={i}>
                    <summary><span className="mono">{when(r.started_at)}</span><span className={`state ${r.ok === false ? "bad" : "ok"}`}>{r.ok === null ? "Running" : r.ok ? "OK" : "Had errors"}</span></summary>
                    <pre>{hideEmails(r.summary || "")}</pre>
                  </details>
                ))}
              </div>
            </details>
          </div>
        </Section>

        <p className="note">Paper-money pilot on Alpaca. All money in US dollars; times in India Standard Time unless marked US (ET). Nothing here is investment advice.</p>
      </main>
    </>
  );
}
