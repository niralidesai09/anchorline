import { requireView } from "@/lib/session";
import { overview, tradeStats, rulesCheck, START_EQUITY } from "@/lib/dashboard";
import { Nav, Change, ValueChart, Stat, NotConnected, usd, pctS, signed, tone, Scoreboard } from "../ui";

export const dynamic = "force-dynamic";

export default async function Anand() {
  const role = await requireView("anand");
  let ov, stats, rules;
  try {
    [ov, stats, rules] = await Promise.all([overview(), tradeStats(), rulesCheck()]);
  } catch (e) {
    return <main className="wrap"><Nav role={role} on="anand" /><NotConnected error={String((e as Error).message)} /></main>;
  }
  const beat = ov.spyPct !== null ? ov.totalPct - ov.spyPct : null;
  return (
    <main className="wrap">
      <Nav role={role} on="anand" />
      <p className="lede">
        The pilot is {ov.totalChange >= 0 ? "up" : "down"} {usd(Math.abs(ov.totalChange))} ({pctS(ov.totalPct)}) since it started
        {beat !== null ? `, ${beat >= 0 ? "ahead of" : "behind"} the S&P 500 by ${Math.abs(beat).toFixed(2)} points` : ""}.
      </p>
      <div className="grid g4">
        <Stat k="Total value" v={usd(ov.equity)}><Change value={ov.totalChange} pct={ov.totalPct} label="since start" /></Stat>
        <Stat k="S&P 500 over the same days" v={ov.spyPct !== null ? pctS(ov.spyPct) : "—"} small>
          {beat !== null ? <span className={`pill ${tone(beat)}`}>{beat >= 0 ? "▲ Pilot ahead" : "▼ Pilot behind"} by {Math.abs(beat).toFixed(2)} pts</span> : null}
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
          <span className="badge ok">✔ Rules respected — no stock above 10%, cash never negative, no borrowing, every trade has its news</span>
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
