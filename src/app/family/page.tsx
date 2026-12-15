import { requireView } from "@/lib/session";
import { overview, tradeStats, SAMPLE_FAMILY, START_EQUITY } from "@/lib/dashboard";
import { Nav, Change, ValueChart, Stat, NotConnected, usd, signed, word } from "../ui";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // room for the backup run started after the page is sent

export default async function Family() {
  const role = await requireView("family");
  let ov, stats;
  try {
    [ov, stats] = await Promise.all([overview(), tradeStats()]);
  } catch (e) {
    return <main className="wrap"><Nav role={role} on="family" /><NotConnected error={String((e as Error).message)} /></main>;
  }
  const share = SAMPLE_FAMILY.pct / 100;
  const value = ov.equity * share;
  const start = START_EQUITY * share;
  const today = ov.dayChange * share;
  return (
    <main className="wrap">
      <Nav role={role} on="family" />
      <p className="badge warn">SAMPLE VIEW — ownership percentages are illustrative, not real family data.</p>
      <p className="lede">
        Your family&apos;s share is worth {usd(value)}. It is {word(today)} {usd(Math.abs(today))} today.
      </p>
      <div className="grid g3">
        <Stat k={`${SAMPLE_FAMILY.name}'s share`} v={usd(value)}><Change value={value - start} pct={ov.totalPct} label="since start" /></Stat>
        <Stat k="Today" v={signed(today)}><Change pct={ov.dayPct} /></Stat>
        <Stat k="Your part of the pilot" v={`${SAMPLE_FAMILY.pct}%`} small><span className="muted small">of {usd(ov.equity)} in total</span></Stat>
      </div>
      <h2>Your share over the pilot</h2>
      <ValueChart series={ov.series} base={START_EQUITY} scale={share} label={`${SAMPLE_FAMILY.name}'s share (paper money)`} />
      <h2>In plain words</h2>
      <div className="card">
        <p>Anchorline is testing a system that buys US shares only when there is specific company news, and sells each one within three trading days. It never puts more than a tenth of the money into one company and never borrows.</p>
        <p>So far it has finished {stats.closed} trades; {stats.wins} of them made money. Your family owns {SAMPLE_FAMILY.pct}% of the pilot, so you share {SAMPLE_FAMILY.pct}% of every gain and loss.</p>
      </div>
      <p className="note">Sample view: ownership percentages are illustrative ({SAMPLE_FAMILY.name} = {SAMPLE_FAMILY.pct}%; the 14 families total 100%). Paper money only. Nothing here is investment advice.</p>
    </main>
  );
}
