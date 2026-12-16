import { requireView } from "@/lib/session";
import {
  overview, tradesAll, tradeStats, decisionsLog, quietSummary, pace, marketStrip, trustBoard, ruleHistory, inboxSummary, reportsLog,
  costSummary, costByDay, systemStatus, START_EQUITY, rulesCheck, newsFlow, exposure, tickerItems,
} from "@/lib/dashboard";
import { marketState, tradingDays, dayIndex, etParts } from "@/lib/market";
import { rulesList } from "@/lib/config";
import { KARTHIK_EMAIL } from "@/lib/env";
import { ValueChart, NotConnected, Empty, Icon, RulesHeld, RulesList, Change, usd, pctS, when, ago } from "../ui";
import { Shell, Lede, Grid, Panel, Kpi, Donut, Gauge, Bars, Meter, Delta } from "../kit";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // room for the backup run started after the page is sent

/** Only the investment head's address stays readable; any other address is removed entirely. */
const KARTHIK = (process.env.KARTHIK_EMAIL || "squad_1@pg27.mesaschool.co").toLowerCase();
const hideEmails = (text: string) =>
  text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => (m.toLowerCase() === KARTHIK ? m : "(another sender)"));

const EMAIL_STATE: Record<string, string> = {
  rule_change: "Rules changed", ambiguous: "Asked to clarify", rejected: "Refused", no_change: "Answered",
  unreadable: "Asked to resend", stale: "Too old to act on",
};
const SECTOR_COLORS = ["var(--c-blue)", "var(--c-violet)", "var(--c-cyan)", "var(--c-pink)", "var(--up)", "var(--c-indigo)", "var(--c-teal)"];

export default async function Karthik({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const role = await requireView("karthik");
  const { q = "" } = await searchParams;
  let data;
  try {
    const [ov, trades, stats, decisions, trust, rules, inbox, reports, status, check, ms, days, flow, costDays] = await Promise.all([
      overview(), tradesAll(), tradeStats(), decisionsLog(q, 14), trustBoard(), ruleHistory(), inboxSummary(), reportsLog(), systemStatus(), rulesCheck(),
      marketState(), tradingDays(), newsFlow(), costByDay(),
    ]);
    const [quiet, cost, exp] = await Promise.all([quietSummary(ms), costSummary(stats.closed), exposure(ov.positions, ov.cash, ov.equity)]);
    data = { ov, trades, stats, decisions, trust, rules, inbox, reports, status, check, ms, days, flow, costDays, quiet, cost, exp };
  } catch (e) {
    return <Shell role={role} on="karthik"><NotConnected error={String((e as Error).message)} /></Shell>;
  }
  const { ov, trades, stats, decisions, trust, rules, inbox, reports, status, check, ms, days, flow, costDays, quiet, cost, exp } = data;
  const cfg = status.config;
  const hbAge = status.heartbeat ? (Date.now() - new Date(status.heartbeat.at).getTime()) / 60000 : Infinity;
  const healthy = hbAge < 5 && !!status.heartbeat?.ok;
  const open = trades.filter((t) => t.status === "open" || t.status === "submitted");
  const p = pace(stats.closed, open.length, ms);
  const mk = marketStrip(ms);
  const vsSpy = ov.spyPct !== null ? ov.totalPct - ov.spyPct : null;
  const dayWord = Math.abs(ov.dayChange) < 0.5 ? "flat" : ov.dayChange > 0 ? `up ${usd(ov.dayChange)}` : `down ${usd(Math.abs(ov.dayChange))}`;
  const today = ms.etDate;
  const newToday = trades.filter((t) => etParts(new Date(t.created_at)).date === today).length;
  const boughtThisSession = trades.filter((t) => t.entry_at && etParts(new Date(t.entry_at)).date === ms.sessionDate).length;
  const largest = ov.positions.reduce((m, x) => Math.max(m, (Number(x.market_value) / ov.equity) * 100), 0);
  const topSector = exp.sectors[0];
  const heldDays = (t: (typeof trades)[number]) => {
    if (t.entry_day_index == null) return null;
    const end = t.status === "closed" && t.exit_at ? dayIndex(days, etParts(new Date(t.exit_at)).date) : ms.todayIndex;
    return end >= 0 ? end - Number(t.entry_day_index) + 1 : null;
  };
  const maxBar = Math.max(1, ...quiet.reasons.map((r) => r.n));
  const flowTotal = flow.reduce((s, f) => s + f.value, 0);

  return (
    <Shell role={role} on="karthik" ticker={tickerItems(ov, ms, status.version, status.heartbeat?.at)}>
      <Lede kicker={`Karthik's desk · ${new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long" })}`}>
        The portfolio is <em>{dayWord}</em> today. {open.length} {open.length === 1 ? "trade is" : "trades are"} open and {stats.closed} {stats.closed === 1 ? "is" : "are"} complete.
      </Lede>

      <Grid>
        <Kpi label="Portfolio value · paper money" value={usd(ov.equity)} accent="var(--accent)"
          sub={<><Change value={ov.totalChange} pct={ov.totalPct} /> since 14 Dec</>} />
        <Kpi label="Today" value={<>{ov.dayChange > 0 ? "+" : ov.dayChange < 0 ? "−" : ""}{usd(Math.abs(ov.dayChange))}</>} accent={ov.dayChange > 0 ? "var(--up)" : ov.dayChange < 0 ? "var(--down)" : undefined}
          sub={<><Delta pct={ov.dayPct} /> <span>safety stop at −{cfg.daily_loss_limit_pct}%</span></>} />
        <Kpi label="Against the S&P 500 since start" value={vsSpy === null ? "—" : `${vsSpy > 0 ? "+" : vsSpy < 0 ? "−" : ""}${Math.abs(vsSpy).toFixed(2)} pts`} accent="var(--c-blue)"
          sub={<>S&P 500 {ov.spyPct !== null ? pctS(ov.spyPct) : "—"} · pilot {pctS(ov.totalPct)}</>} />
        <Kpi label="Completed trades · target 20" value={<>{stats.closed}<small> / 20</small></>} accent="var(--c-violet)"
          sub={p.done ? <>Target reached</> : p.left ? <>Needs <b>{p.need}</b> in {p.left} {p.left === 1 ? "session" : "sessions"} (≈{p.perSession} each)</> : <>Window ended</>} />

        <Panel span={8} title="Portfolio value against the S&P 500" aside="same $100,000 from the 14 Dec open · US dollars">
          <ValueChart series={ov.series} bench={ov.spySeries} base={START_EQUITY} label="Pilot portfolio" from={ov.startMs} />
        </Panel>

        <Panel span={4} title="Today at a glance" aside={mk.open ? "market open" : "market closed"}>
          <div className="gauges">
            <Gauge label="Completed" value={stats.closed} max={20} display={`${stats.closed}/20`} sub={`${stats.wins} made money`} color="var(--c-violet)" />
            <Gauge label="Money invested" value={exp.invested} max={ov.equity} display={`${Math.round((exp.invested / ov.equity) * 100)}%`} sub={`${usd(ov.cash)} in cash`} color="var(--c-blue)" />
            <Gauge label="Open positions" value={open.length} max={cfg.max_open_positions} display={`${open.length}/${cfg.max_open_positions}`} sub={`about ${cfg.buy_target_pct}% each`} color="var(--c-cyan)" />
            <Gauge label="New trades today" value={newToday} max={cfg.max_new_trades_per_day} display={`${newToday}/${cfg.max_new_trades_per_day}`} sub={`US date ${today}`} color="var(--accent)" />
          </div>
        </Panel>

        <Panel span={8} title="Open positions" aside="live from the broker · stop-loss and target on every one" flush>
          {ov.positions.length === 0 ? (
            <Empty title="No open positions.">The money is in cash. New buys happen only on fresh, specific company news during US hours ({mk.status}).</Empty>
          ) : (
            <div className="scroll">
              <table className="pos">
                <thead><tr><th>Stock</th><th className="n">Shares</th><th className="n">Bought at</th><th className="n">Now</th><th className="n">Value</th><th className="n">Result</th><th className="n">Day</th><th className="n">Stop / target</th></tr></thead>
                <tbody>
                  {ov.positions.map((x) => {
                    const t = open.find((o) => o.symbol === x.symbol);
                    const held = t ? heldDays(t) : null;
                    return (
                      <tr key={x.symbol}>
                        <td><b className="ticker">{x.symbol}</b></td>
                        <td className="n">{Number(x.qty)}</td>
                        <td className="n">{usd(Number(x.avg_entry_price), 2)}</td>
                        <td className="n">{usd(Number(x.current_price), 2)}</td>
                        <td className="n">{usd(Number(x.market_value))}</td>
                        <td className="n"><Delta pct={Number(x.unrealized_plpc) * 100} value={Number(x.unrealized_pl)} /></td>
                        <td className="n">{held ? `${held} of ${cfg.max_hold_days}` : "—"}</td>
                        <td className="n">{t ? `${usd(Number(t.stop_price), 2)} / ${usd(Number(t.take_profit_price), 2)}` : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel span={4} title="Where the money is" aside="cash vs sectors">
          <Donut label="Where the money is"
            center={`${Math.round((ov.cash / ov.equity) * 100)}%`} sub="in cash"
            parts={[
              ...exp.sectors.map((s, i) => ({ label: s.sector, value: s.value, color: SECTOR_COLORS[i % SECTOR_COLORS.length], note: `${s.pct.toFixed(1)}%` })),
              { label: "Cash", value: Math.max(0, ov.cash), color: "var(--line-strong)", note: usd(ov.cash) },
            ]} />
          <p className="big-note">Sector cap {cfg.max_sector_pct}%{topSector ? ` · largest now ${topSector.sector} ${topSector.pct.toFixed(1)}%` : ""}. Never borrows: cash can&apos;t go below $0.</p>
        </Panel>

        <Panel span={6} title={boughtThisSession ? "This session's funnel" : "Why quiet"} aside={`US session ${quiet.date} · from the decisions log`}>
          <p style={{ margin: "0 0 12px", fontWeight: 600 }}>{quiet.total ? quiet.sentence : "Nothing screened for this session yet."}</p>
          {quiet.reasons.length ? (
            <div className="funnel">
              {quiet.reasons.slice(0, 7).map((r) => (
                <div className="bar-row" key={r.category}><span>{r.words}</span><span className="n">{r.n}</span><span className="track"><span style={{ width: `${(r.n / maxBar) * 100}%` }} /></span></div>
              ))}
            </div>
          ) : null}
          <p className="small muted" style={{ margin: "12px 0 0" }}>The AI screen starts 45 minutes before the open (7:15 pm IST). {quiet.waiting} company news {quiet.waiting === 1 ? "item is" : "items are"} read and waiting for it. Skipping is a normal answer: a trade without a good reason is worse than no trade.</p>
        </Panel>

        <Panel span={6} title="News read per hour" aside={`last 24 hours · ${flowTotal} company items · IST`}>
          <Bars data={flow} label="Company news items read per hour" highlightLast />
          <p className="big-note">Alpaca news (Benzinga and wires) and SEC 8-K filings, read every minute. Duplicates count once.</p>
        </Panel>

        <Panel span={12} title="Every trade" aside={`${trades.length} so far · times in IST · each has a Why? drawer`} flush>
          {trades.length === 0 ? (
            <Empty title="No trades yet.">The system buys only when a specific, fresh news event passes every check. The decisions feed below shows every item it looked at and why it did not buy.</Empty>
          ) : (
            <table className="trades">
              <thead><tr><th>Stock</th><th>Side</th><th className="n">Entry</th><th className="n">Exit</th><th className="n">Size</th><th className="n">Result</th><th className="n">vs S&P 500</th><th className="n">Days held</th><th>Exit reason</th></tr></thead>
              {trades.map((t) => {
                const closed = t.status === "closed";
                const r = closed ? Number(t.return_pct) : null;
                const held = heldDays(t);
                const lag = t.entry_at ? Math.round((new Date(t.entry_at).getTime() - new Date(t.news_published_at).getTime()) / 60000) : null;
                return (
                  <tbody key={t.id}>
                    <tr className="main">
                      <td className="t" data-label="Stock"><b className="ticker">{t.symbol}</b></td>
                      <td data-label="Side">Buy, then sell</td>
                      <td className="n" data-label="Entry">{t.entry_price ? usd(Number(t.entry_price), 2) : "pending"}</td>
                      <td className="n" data-label="Exit">{closed ? usd(Number(t.exit_price), 2) : "open"}</td>
                      <td className="n" data-label="Size">{t.entry_price ? usd(Number(t.qty) * Number(t.entry_price)) : `${t.qty} sh`}</td>
                      <td className="n" data-label="Result">{r !== null ? <Delta pct={r} value={Number(t.pnl)} /> : "—"}</td>
                      <td className="n" data-label="vs S&P 500">{closed ? <Delta pct={Number(t.excess_return_pct)} suffix=" pts" /> : "—"}</td>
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
                          <div><dt>News time vs trade time</dt><dd className="mono">{when(t.news_published_at)} → {when(t.entry_at)}{lag !== null ? ` (${lag} min later)` : ""}</dd></div>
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
        </Panel>

        <Panel span={7} title="Decisions feed" aside="every news item reviewed, newest first" id="decisions" flush>
          <form className="search" action="/karthik#decisions" method="get" role="search" style={{ padding: "0 16px" }}>
            <input type="search" name="q" defaultValue={q} placeholder="Search a ticker, source or reason (e.g. stale)" aria-label="Search the decisions log" />
            <button type="submit">Search</button>
          </form>
          {decisions.length === 0 ? (
            <Empty title={q ? `Nothing matches “${q}”.` : "No decisions yet."}>{q ? "Try a ticker, a source such as sec:8-K, or a reason such as duplicate." : "Every item the system screens shows here with its outcome and a one-line reason."}</Empty>
          ) : (
            <div className="tape">
              {decisions.map((d) => (
                <a key={d.id} href={d.url} target="_blank" rel="noreferrer" title={`${d.headline}\n${d.reason}`}>
                  <span className="sym">{d.symbol}</span>
                  <span className="why">{d.reason}</span>
                  <span className={`pill ${d.outcome}`}>{d.outcome === "bought" ? "Bought" : d.outcome === "blocked" ? "Blocked" : "Skipped"}</span>
                </a>
              ))}
            </div>
          )}
        </Panel>

        <Panel span={5} title="Risk limits" aside="live use of each limit">
          <div className="mtrs">
            <Meter label="Largest stock" used={largest} limit={cfg.max_position_pct} fmt={(n) => `${n.toFixed(1)}%`} />
            <Meter label="Open positions" used={open.length} limit={cfg.max_open_positions} fmt={(n) => String(n)} />
            <Meter label="New trades today" used={newToday} limit={cfg.max_new_trades_per_day} fmt={(n) => String(n)} />
            <Meter label="Largest sector" used={topSector?.pct ?? 0} limit={cfg.max_sector_pct} fmt={(n) => `${n.toFixed(1)}%`} />
            <Meter label="Today's fall vs safety stop" used={Math.max(0, -ov.dayPct)} limit={cfg.daily_loss_limit_pct} fmt={(n) => `${n.toFixed(2)}%`} />
            <Meter label="AI spend today" used={cost.today} limit={cost.cap} fmt={(n) => `$${n.toFixed(2)}`} />
          </div>
          <div style={{ marginTop: 16 }}><RulesHeld ok={check.ok} issues={check.issues} items={check.board} note={check.broker} /></div>
        </Panel>

        <Panel span={6} title="How much each news source is trusted" aside="out of 150 · moves after trades close, judged against the S&P 500" flush>
          <div className="rows">
            {trust.length === 0 ? <Empty title="No sources read yet." /> : null}
            {trust.map((s) => (
              <div className="trust" key={s.source}>
                <div>
                  <b>{s.source}</b>
                  <div className="faint small">{s.change ? `${s.change.from} → ${s.change.to}: ${s.change.why}` : `starting score · ${s.items} items in 5 days · no completed trades yet`}</div>
                </div>
                <div className="meter"><span style={{ width: `${Math.min(100, (s.trust / 150) * 100)}%` }} /></div>
                <span className="mono" style={{ textAlign: "right" }}>{s.trust}</span>
              </div>
            ))}
          </div>
        </Panel>

        <Panel span={6} title="Running cost" aside="AI only, US dollars, by US trading date (ET)">
          <div className="kv">
            <div><div className="k">Today</div><div className="v">${cost.today.toFixed(2)}</div></div>
            <div><div className="k">Whole pilot</div><div className="v">${cost.total.toFixed(2)}</div></div>
            <div><div className="k">Per completed trade</div><div className="v">{cost.perTrade !== null ? `$${cost.perTrade.toFixed(2)}` : "—"}</div></div>
            <div><div className="k">Daily cap</div><div className="v">${cost.cap.toFixed(2)}</div></div>
          </div>
          {costDays.length ? <div style={{ marginTop: 14 }}><Bars data={[...costDays].reverse().map((c) => ({ label: c.day.slice(5), value: Math.round(Number(c.usd) * 100) / 100 }))} label="AI cost per US trading day in dollars" color="var(--c-violet)" unit="$" /></div> : null}
          {cost.stages.length ? <p className="big-note">Most spent on <b>{cost.stages[0].stage}</b> (${cost.stages[0].usd.toFixed(2)}, {cost.stages[0].calls} calls). Hosting, database and news run on free tiers; at the cap, analysis stops and sales keep running.</p> : null}
        </Panel>

        <Panel span={6} title={`Rules in force · v${status.version}`} aside="one list, shown on every view and in every email">
          <RulesList rules={rulesList(cfg)} version={status.version} />
          <details className="drawer" style={{ marginTop: 6 }}>
            <summary><Icon name="chevron" size={14} />Version history ({rules.length})</summary>
            <div className="rows">
              {rules.map((r) => (
                <div key={r.version} className="trade">
                  <div className="trade-head"><span className="mono">v{r.version}</span><span className="faint small">{r.changed_by === KARTHIK_EMAIL ? "Karthik by email" : r.changed_by} · {when(r.created_at)}</span></div>
                  <div className="headline">{r.change_summary}</div>
                </div>
              ))}
            </div>
          </details>
        </Panel>

        <Panel span={6} title="Karthik's emails" aside={`only ${KARTHIK_EMAIL} can change rules`} flush>
          <div className="rows">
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
                {m.reply_text ? <details className="drawer"><summary><Icon name="chevron" size={14} />Reply {m.reply_sent ? "sent" : "NOT sent"}</summary><pre>{hideEmails(m.reply_text)}</pre></details> : null}
              </div>
            ))}
            <div className="faint small">
              {inbox.others} other {inbox.others === 1 ? "email" : "emails"} ignored (not from the allowed sender).
              {inbox.spoofed ? ` ${inbox.spoofed} used Karthik's address but failed authentication, so ${inbox.spoofed === 1 ? "it was" : "they were"} ignored too.` : ""}
            </div>
          </div>
        </Panel>

        <Panel span={6} title="Reports sent" aside={`to ${KARTHIK_EMAIL} · 7:30 pm IST before each open`} flush>
          <div className="rows">
            {reports.length === 0 ? <Empty title="No report sent yet.">The first goes out at {mk.report}. Quiet days get a report too, saying why nothing was done.</Empty> : null}
            {reports.map((r) => (
              <div key={r.report_date} className="mail">
                <div className="trade-head">
                  <b>{r.report_date === "2099-01-01" ? "Final summary" : `US session ${r.report_date}`}</b>
                  <span className={`state ${r.sent_at && !r.last_error ? "ok" : "bad"}`}>{r.sent_at ? (r.last_error ? "Returned (bounced)" : "Sent, no bounce") : `Not sent (${r.attempts} ${r.attempts === 1 ? "try" : "tries"})`}</span>
                </div>
                <div className="meta">{r.sent_at ? `Sent ${when(r.sent_at)}` : "Not sent"} · to {r.recipient || KARTHIK_EMAIL} · “{r.subject}”{r.last_error ? ` · error: ${hideEmails(String(r.last_error)).slice(0, 120)}` : ""}</div>
                {r.body ? <details className="drawer"><summary><Icon name="chevron" size={14} />Open this email</summary><pre>{hideEmails(r.body)}</pre></details> : null}
              </div>
            ))}
          </div>
        </Panel>

        <Panel span={6} title="System health" aside="runs every minute, with nobody pressing a button">
          <span className={`live ${healthy ? "" : "off"}`}><i />{healthy ? "Running" : "Check the system"}. Last run {ago(status.heartbeat?.at)}. {status.runs24} runs and {status.errors24} {status.errors24 === 1 ? "error" : "errors"} in 24 hours.</span>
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
        </Panel>
      </Grid>

      <p className="note">Paper-money pilot on Alpaca. Money in US dollars; times in India Standard Time unless marked US (ET). Nothing here is investment advice.</p>
    </Shell>
  );
}
