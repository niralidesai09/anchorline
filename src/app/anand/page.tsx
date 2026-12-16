import { requireView } from "@/lib/session";
import { overview, tradeStats, rulesCheck, START_EQUITY, systemStatus } from "@/lib/dashboard";
import { rulesList } from "@/lib/config";
import { Nav, Change, ValueChart, NotConnected, Hero, Strip, Fact, Section, RulesHeld, RulesList, usd, pctS } from "../ui";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // room for the backup run started after the page is sent

export default async function Anand() {
  const role = await requireView("anand");
  let d;
  try {
    const [ov, stats, rules, status] = await Promise.all([overview(), tradeStats(), rulesCheck(), systemStatus()]);
    d = { ov, stats, rules, status };
  } catch (e) {
    return <><Nav role={role} on="anand" /><main className="wrap"><NotConnected error={String((e as Error).message)} /></main></>;
  }
  const { ov, stats, rules, status } = d;
  const hasTraded = stats.closed + stats.open > 0;
  // One benchmark, one start: the S&P 500 (SPY) from the open of the first pilot session, Mon 14 Dec.
  const vs = ov.spyPct !== null ? ov.totalPct - ov.spyPct : null;
  const best = stats.bestTrade && stats.bestTrade.pnl > 0 ? stats.bestTrade : null;
  const worst = stats.worstTrade && stats.worstTrade.pnl < 0 ? stats.worstTrade : null;
  const pts = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(2)} pts`;
  return (
    <>
      <Nav role={role} on="anand" />
      <main className="wrap">
        <Hero
          statement={
            vs === null ? <>The pilot is worth {usd(ov.equity)}. The S&P 500 comparison will appear once its prices load.</>
              : <>Since the pilot started on 14 December it is <em>{vs >= 0 ? "ahead of" : "behind"}</em> the S&P 500 by {Math.abs(vs).toFixed(2)} points{!hasTraded ? ", because it has held cash and not traded yet" : ""}.</>
          }
          value={vs === null ? "—" : pts(vs)}
          caption="Portfolio vs S&P 500, percentage points, since the open on Mon 14 Dec"
        />

        <Strip cols={4}>
          <Fact k="Portfolio value" v={usd(ov.equity)}><Change pct={ov.totalPct} label="since start" /></Fact>
          <Fact k="S&P 500, same days" v={ov.spyPct !== null ? pctS(ov.spyPct) : "—"}><span>from the 14 Dec open</span></Fact>
          <Fact k="Biggest win" v={best ? best.symbol : "—"}>{best ? <Change value={best.pnl} pct={best.return_pct} /> : <span>No winning trade yet</span>}</Fact>
          <Fact k="Biggest loss" v={worst ? worst.symbol : "—"}>{worst ? <Change value={worst.pnl} pct={worst.return_pct} /> : <span>No losing trade yet</span>}</Fact>
        </Strip>

        <Section title="Portfolio value against the S&P 500" aside="same $100,000, same start">
          <ValueChart series={ov.series} bench={ov.spySeries} base={START_EQUITY} label="Pilot portfolio" from={ov.startMs} />
        </Section>

        <Section title="Rules respected?">
          <RulesHeld ok={rules.ok} issues={rules.issues} items={rules.board} note={rules.broker} />
          <p className="note" style={{ marginTop: 16 }}>Why not put everything into the hottest stock? Because one bad call could wipe out the families&apos; savings. These limits make sure no single bet can.</p>
        </Section>

        <Section title="The rules">
          <RulesList rules={rulesList(status.config)} version={status.version} compact />
        </Section>

        <p className="note">{stats.closed} completed {stats.closed === 1 ? "trade" : "trades"}, {stats.wins} profitable. Paper money on Alpaca, in US dollars. Nothing here is investment advice.</p>
      </main>
    </>
  );
}
