import { requireView } from "@/lib/session";
import { overview, tradeStats, rulesCheck, START_EQUITY } from "@/lib/dashboard";
import { Nav, Change, ValueChart, Stat, NotConnected, usd, pctS, signed, tone, Scoreboard } from "../ui";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // room for the backup run started after the page is sent

export default async function Anand() {
  const role = await requireView("anand");
  let ov, stats, rules;
  try {
    [ov, stats, rules] = await Promise.all([overview(), tradeStats(), rulesCheck()]);
  } catch (e) {
    return <main className="wrap"><Nav role={role} on="anand" /><NotConnected error={String((e as Error).message)} /></main>;
  }
  // With no trade yet the money is simply sitting in cash: don't claim to "beat" the market.
  const hasTraded = stats.closed + stats.open > 0;
  const beat = hasTraded && ov.spyPct !== null ? ov.totalPct - ov.spyPct : null;
  const flat = Math.abs(ov.totalChange) < 0.5;
  return (
    <main className="wrap">
      <Nav role={role} on="anand" />
      <p className="lede">
        {!hasTraded
          ? `No trades yet, so all ${usd(ov.equity)} is still in cash${ov.spyPct !== null ? `. The S&P 500 is ${pctS(ov.spyPct)} over the same days` : ""}.`
          : <>The pilot is {flat ? "flat" : ov.totalChange > 0 ? `up ${usd(ov.totalChange)}` : `down ${usd(Math.abs(ov.totalChange))}`} ({pctS(ov.totalPct)}) since it started
            {beat !== null ? `, ${beat >= 0 ? "ahead of" : "behind"} the S&P 500 by ${Math.abs(beat).toFixed(2)} points` : ""}.</>}
      </p>
      <div className="grid g4">
        <Stat k="Total value" v={usd(ov.equity)}><Change value={ov.totalChange} pct={ov.totalPct} label="since start" /></Stat>
        <Stat k="S&P 500 over the same days" v={ov.spyPct !== null ? pctS(ov.spyPct) : "—"} small>
          {beat !== null ? <span className={`pill ${tone(beat)}`}>{beat >= 0 ? "▲ Pilot ahead" : "▼ Pilot behind"} by {Math.abs(beat).toFixed(2)} pts</span> : <span className="muted small">Comparison starts with the first trade</span>}
        </Stat>
        <Stat k="Biggest win" v={stats.bestTrade && stats.bestTrade.pnl > 0 ? stats.bestTrade.symbol : "—"} small>
          {stats.bestTrade && stats.bestTrade.pnl > 0 ? <span className="pill up">▲ {signed(stats.bestTrade.pnl)} ({pctS(stats.bestTrade.return_pct)})</span> : <span className="muted small">No winning trade yet</span>}
        </Stat>
        <Stat k="Biggest loss" v={stats.worstTrade && stats.worstTrade.pnl < 0 ? stats.worstTrade.symbol : "—"} small>
          {stats.worstTrade && stats.worstTrade.pnl < 0 ? <span className="pill down">▼ {signed(stats.worstTrade.pnl)} ({pctS(stats.worstTrade.return_pct)})</span> : <span className="muted small">No losing trade yet</span>}
        </Stat>
      </div>
      <div style={{ marginTop: 16 }}>
        {rules.ok ? (
          <span className="badge ok">✔ Rules respected — checked now and across every completed trade: no stock above the cap, cash never negative, no shorting, every trade has its news, none held past 3 trading days</span>
        ) : (
          <span className="badge bad">✖ Rule check needs attention: {rules.issues.join("; ")}</span>
        )}
      </div>
      <Scoreboard items={rules.board} />
      <p className="note">Why not put everything into the hottest stock? Because one bad call could wipe out the families' savings. These limits make sure no single bet can.</p>
      <h2>Portfolio value</h2>
      <ValueChart series={ov.series} base={START_EQUITY} label="Total portfolio value (paper money)" />
      <p className="note">{stats.closed} completed trades, {stats.wins} profitable. Paper money on Alpaca. Nothing here is investment advice.</p>
    </main>
  );
}
