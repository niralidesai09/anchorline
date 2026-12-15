import { requireView } from "@/lib/session";
import { overview, tradeStats, rulesCheck, START_EQUITY } from "@/lib/dashboard";
import { Nav, Change, ValueChart, NotConnected, Scoreboard, Hero, Strip, Fact, Section, Icon, usd, signed, pctS } from "../ui";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // room for the backup run started after the page is sent

export default async function Anand() {
  const role = await requireView("anand");
  let ov, stats, rules;
  try {
    [ov, stats, rules] = await Promise.all([overview(), tradeStats(), rulesCheck()]);
  } catch (e) {
    return <><Nav role={role} on="anand" /><main className="wrap"><NotConnected error={String((e as Error).message)} /></main></>;
  }
  // With no trade yet the money is simply sitting in cash: don't claim to "beat" the market.
  const hasTraded = stats.closed + stats.open > 0;
  const beat = hasTraded && ov.spyPct !== null ? ov.totalPct - ov.spyPct : null;
  const flat = Math.abs(ov.totalChange) < 0.5;
  const best = stats.bestTrade && stats.bestTrade.pnl > 0 ? stats.bestTrade : null;
  const worst = stats.worstTrade && stats.worstTrade.pnl < 0 ? stats.worstTrade : null;
  return (
    <>
      <Nav role={role} on="anand" />
      <main className="wrap">
        <Hero
          statement={
            !hasTraded
              ? <>No trades yet, so all {usd(ov.equity)} is still in cash{ov.spyPct !== null ? <>. The S&P 500 is {pctS(ov.spyPct)} over the same days</> : null}.</>
              : <>The pilot is <em>{flat ? "flat" : ov.totalChange > 0 ? `up ${usd(ov.totalChange)}` : `down ${usd(Math.abs(ov.totalChange))}`}</em> since it started{beat !== null ? <>, {beat >= 0 ? "ahead of" : "behind"} the S&P 500 by {Math.abs(beat).toFixed(2)} points</> : null}.</>
          }
          value={usd(ov.equity)}
          caption="Total value, paper money"
        >
          <Change lg value={ov.totalChange} pct={ov.totalPct} label="since start" />
        </Hero>

        <Strip cols={3}>
          <Fact k="S&P 500, same days" v={ov.spyPct !== null ? pctS(ov.spyPct) : "—"}>
            {beat !== null ? <Change pct={beat} label={beat >= 0 ? "pts ahead" : "pts behind"} /> : <span>Comparison starts with the first trade</span>}
          </Fact>
          <Fact k="Biggest win" v={best ? best.symbol : "—"}>{best ? <Change value={best.pnl} pct={best.return_pct} /> : <span>No winning trade yet</span>}</Fact>
          <Fact k="Biggest loss" v={worst ? worst.symbol : "—"}>{worst ? <Change value={worst.pnl} pct={worst.return_pct} /> : <span>No losing trade yet</span>}</Fact>
        </Strip>

        <Section title="Portfolio value" aside="against the $100,000 start">
          <ValueChart series={ov.series} base={START_EQUITY} label="Total portfolio value (paper money)" />
        </Section>

        <Section title="Rules respected?">
          {rules.ok ? (
            <div className="verdict ok"><Icon name="check" size={20} /><div>Rules respected<span>Now and across every completed trade: no stock above the cap, cash never negative, no shorting, every trade has its news, none held past 3 trading days.</span></div></div>
          ) : (
            <div className="verdict bad"><Icon name="x" size={20} /><div>Needs attention<span>{rules.issues.join("; ")}</span></div></div>
          )}
          <Scoreboard items={rules.board} />
          <p className="note" style={{ marginTop: 16 }}>Why not put everything into the hottest stock? Because one bad call could wipe out the families&apos; savings. These limits make sure no single bet can.</p>
        </Section>

        <p className="note">{stats.closed} completed {stats.closed === 1 ? "trade" : "trades"}, {stats.wins} profitable{signed(stats.realised || 0) !== "$0" ? `, ${signed(Number(stats.realised || 0))} realised` : ""}. Paper money on Alpaca. Nothing here is investment advice.</p>
      </main>
    </>
  );
}
