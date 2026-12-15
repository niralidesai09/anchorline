import { requireView } from "@/lib/session";
import { overview, tradeStats, SAMPLE_FAMILY, START_EQUITY } from "@/lib/dashboard";
import { Nav, Change, ValueChart, NotConnected, Hero, Strip, Fact, Section, Icon, usd, signed } from "../ui";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // room for the backup run started after the page is sent

export default async function Family() {
  const role = await requireView("family");
  let ov, stats;
  try {
    [ov, stats] = await Promise.all([overview(), tradeStats()]);
  } catch (e) {
    return <><Nav role={role} on="family" /><main className="wrap"><NotConnected error={String((e as Error).message)} /></main></>;
  }
  const share = SAMPLE_FAMILY.pct / 100;
  const value = ov.equity * share;
  const start = START_EQUITY * share;
  const today = ov.dayChange * share;
  const todayWord = Math.abs(today) < 0.5 ? "flat" : today > 0 ? `up ${usd(today)}` : `down ${usd(Math.abs(today))}`;
  return (
    <>
      <Nav role={role} on="family" />
      <main className="wrap">
        <div className="banner"><Icon name="info" size={18} /><div>Sample view. <span>The ownership split is illustrative ({SAMPLE_FAMILY.name} = {SAMPLE_FAMILY.pct}%; the 14 families total 100%). It is not real family data.</span></div></div>
        <Hero
          statement={<>Your family&apos;s share is <em>{todayWord}</em> today. You own {SAMPLE_FAMILY.pct}% of the pilot.</>}
          value={usd(value)}
          caption={`${SAMPLE_FAMILY.name}'s share of the pilot, paper money`}
        >
          <Change lg value={value - start} pct={ov.totalPct} label="since start" />
        </Hero>

        <Strip cols={3}>
          <Fact k="Today" v={signed(today)}><Change pct={ov.dayPct} /></Fact>
          <Fact k="Your part of the pilot" v={`${SAMPLE_FAMILY.pct}%`}><span>of {usd(ov.equity)} in total</span></Fact>
          <Fact k="Trades finished" v={stats.closed}><span>{stats.wins} made money</span></Fact>
        </Strip>

        <Section title="Your share over the pilot">
          <ValueChart series={ov.series} base={START_EQUITY} scale={share} label={`${SAMPLE_FAMILY.name}'s share (paper money)`} />
        </Section>

        <Section title="In plain words">
          <div className="panel pad prose">
            <p>Anchorline is testing a system that buys US shares <strong>only when there is specific company news</strong>, and sells each one within three trading days.</p>
            <p>It never puts more than a tenth of the money into one company and <strong>never borrows</strong>. If the whole pilot falls 8% it stops buying for good.</p>
            <p>So far it has finished {stats.closed} {stats.closed === 1 ? "trade" : "trades"}; {stats.wins} made money. Your family owns {SAMPLE_FAMILY.pct}% of the pilot, so you share {SAMPLE_FAMILY.pct}% of every gain and every loss.</p>
          </div>
        </Section>

        <p className="note">Paper money only. Nothing here is investment advice.</p>
      </main>
    </>
  );
}
