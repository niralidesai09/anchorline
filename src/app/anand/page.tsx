import { requireView } from "@/lib/session";
import { overview, tradeStats, rulesCheck, START_EQUITY, systemStatus, tickerItems, exposure } from "@/lib/dashboard";
import { marketState } from "@/lib/market";
import { rulesList } from "@/lib/config";
import { ValueChart, NotConnected, RulesHeld, RulesList, Change, usd, pctS } from "../ui";
import { Shell, Lede, Grid, Panel, Kpi, Donut, Gauge, Delta } from "../kit";
import { LiveHoldings } from "../live";
import { liveBook } from "@/lib/live";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // room for the backup run started after the page is sent

export default async function Anand() {
  const role = await requireView("anand");
  let d;
  try {
    const [ov, stats, rules, status, ms] = await Promise.all([overview(), tradeStats(), rulesCheck(), systemStatus(), marketState()]);
    const [exp, book] = await Promise.all([exposure(ov.positions, ov.cash, ov.equity), liveBook()]);
    d = { ov, stats, rules, status, ms, exp, book };
  } catch (e) {
    return <Shell role={role} on="anand"><NotConnected error={String((e as Error).message)} /></Shell>;
  }
  const { ov, stats, rules, status, ms, exp, book } = d;
  const hasTraded = stats.closed + stats.open > 0;
  // One benchmark, one start: the S&P 500 (SPY) from the open of the first pilot session, Mon 14 Dec.
  const vs = ov.spyPct !== null ? ov.totalPct - ov.spyPct : null;
  const best = stats.bestTrade && stats.bestTrade.pnl > 0 ? stats.bestTrade : null;
  const worst = stats.worstTrade && stats.worstTrade.pnl < 0 ? stats.worstTrade : null;
  const pts = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(2)} pts`;
  const winRate = stats.closed ? Math.round((stats.wins / stats.closed) * 100) : 0;

  return (
    <Shell role={role} on="anand" ticker={tickerItems(ov, ms, status.version, status.heartbeat?.at)}>
      <Lede kicker="Mr Anand · owner's view">
        {vs === null ? <>The pilot is worth {usd(ov.equity)}. The S&P 500 comparison appears once its prices load.</>
          : <>Since the pilot started on 14 December it is <em>{vs >= 0 ? "ahead of" : "behind"}</em> the S&P 500 by {Math.abs(vs).toFixed(2)} points{!hasTraded ? ", because it has held cash and not traded yet" : ""}.</>}
      </Lede>

      <Grid>
        <Kpi span={6} hero label="Portfolio vs S&P 500 · percentage points since the 14 Dec open" value={vs === null ? "—" : pts(vs)} accent="var(--accent)"
          sub={<>Pilot {pctS(ov.totalPct)} · S&P 500 {ov.spyPct !== null ? pctS(ov.spyPct) : "—"} · same days, same $100,000</>} />
        <Kpi label="Total value · paper money" value={usd(ov.equity)} accent="var(--c-blue)" sub={<>started at {usd(START_EQUITY)}</>} />
        <Kpi label="Gain or loss since start" value={<>{ov.totalChange > 0 ? "+" : ov.totalChange < 0 ? "−" : ""}{usd(Math.abs(ov.totalChange))}</>} accent={ov.totalChange > 0 ? "var(--up)" : ov.totalChange < 0 ? "var(--down)" : undefined}
          sub={<Change pct={ov.totalPct} />} />

        <Panel span={8} title="Portfolio value against the S&P 500" aside="same $100,000, same start · US dollars">
          <ValueChart series={ov.series} bench={ov.spySeries} base={START_EQUITY} label="Pilot portfolio" from={ov.startMs} />
        </Panel>

        <Panel span={4} title="Rules respected?" aside="checked live against the broker">
          <RulesHeld ok={rules.ok} issues={rules.issues} items={rules.board} note={rules.broker} />
          <p className="big-note">Why not put everything into the hottest stock? Because one bad call could wipe out the families&apos; savings. These limits make sure no single bet can.</p>
        </Panel>

        <LiveHoldings initial={book} compact />

        <Kpi label="Biggest win" value={best ? best.symbol : "—"} accent="var(--up)" sub={best ? <Delta pct={best.return_pct} value={best.pnl} /> : <>No winning trade yet</>} />
        <Kpi label="Biggest loss" value={worst ? worst.symbol : "—"} accent="var(--down)" sub={worst ? <Delta pct={worst.return_pct} value={worst.pnl} /> : <>No losing trade yet</>} />

        <Panel span={6} title="Results so far" aside="completed trades · target 20 by 18 Dec">
          <div className="gauges">
            <Gauge label="Completed" value={stats.closed} max={20} display={`${stats.closed}/20`} sub={`${ms.sessionsLeft} ${ms.sessionsLeft === 1 ? "session" : "sessions"} left`} color="var(--c-violet)" />
            <Gauge label="Made money" value={stats.wins} max={Math.max(1, stats.closed)} display={stats.closed ? `${winRate}%` : "—"} sub={stats.closed ? `${stats.wins} of ${stats.closed}` : "after the first sale"} color="var(--up)" />
          </div>
        </Panel>

        <Panel span={6} title="Where the money is" aside="cash vs invested, live">
          <Donut label="Where the money is" center={`${Math.round((ov.cash / ov.equity) * 100)}%`} sub="in cash"
            parts={[
              { label: "Invested in stocks", value: exp.invested, color: "var(--c-blue)", note: usd(exp.invested) },
              { label: "Cash", value: Math.max(0, ov.cash), color: "var(--line-strong)", note: usd(ov.cash) },
            ]} />
        </Panel>

        <Panel span={6} title="The rules" aside="the same list Karthik and the families see">
          <RulesList rules={rulesList(status.config)} version={status.version} compact />
        </Panel>
      </Grid>

      <p className="note">{stats.closed} completed {stats.closed === 1 ? "trade" : "trades"}, {stats.wins} profitable. Paper money on Alpaca, in US dollars. Nothing here is investment advice.</p>
    </Shell>
  );
}
