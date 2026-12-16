import { requireView } from "@/lib/session";
import { overview, tradeStats, quietSummary, SAMPLE_FAMILY, START_EQUITY, systemStatus } from "@/lib/dashboard";
import { marketState } from "@/lib/market";
import { rulesList } from "@/lib/config";
import { Nav, Change, ValueChart, NotConnected, Hero, Strip, Fact, Section, Icon, RulesList, usd, signed, pctS } from "../ui";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // room for the backup run started after the page is sent

export default async function Family() {
  const role = await requireView("family");
  let d;
  try {
    const [ov, stats, ms, status] = await Promise.all([overview(), tradeStats(), marketState(), systemStatus()]);
    d = { ov, stats, ms, status, quiet: await quietSummary(ms) };
  } catch (e) {
    return <><Nav role={role} on="family" /><main className="wrap"><NotConnected error={String((e as Error).message)} /></main></>;
  }
  const { ov, stats, ms, status, quiet } = d;
  const cfg = status.config;
  const share = SAMPLE_FAMILY.pct / 100;
  const value = ov.equity * share;
  const start = START_EQUITY * share;
  const today = ov.dayChange * share;
  const total = value - start;
  const todayWord = Math.abs(today) < 0.5 ? "flat" : today > 0 ? `up ${usd(today)}` : `down ${usd(Math.abs(today))}`;
  const nextOpenIST = ms.nextOpen.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", hour: "numeric", minute: "2-digit" });
  const oneBuy = start * (cfg.buy_target_pct / 100);

  // Three plain sentences, built only from real numbers.
  const week: string[] = [
    Math.abs(total) < 0.5
      ? `Your family's share is still worth ${usd(start)}, the same as when the pilot started on Monday 14 December.`
      : `Your family's share has gone ${total > 0 ? "up" : "down"} ${usd(Math.abs(total))} since the pilot started on Monday 14 December, to ${usd(value)}.`,
    stats.closed + stats.open === 0
      ? quiet.total
        ? `The system has not bought anything yet. In its latest session it looked at ${quiet.total} news stories and none passed every safety check, so the money stayed in cash.`
        : "The system has not bought anything yet. It only buys when there is specific company news, and the first full trading session for it is the next one."
      : `The system has finished ${stats.closed} ${stats.closed === 1 ? "trade" : "trades"} (${stats.wins} made money) and has ${stats.open} still open.`,
    ov.spyPct !== null
      ? `Over the same days the US stock market (the S&P 500) moved ${pctS(ov.spyPct)}${stats.closed + stats.open === 0 ? ", while your share sat safely in cash" : ""}.`
      : "The comparison with the US stock market appears once its prices load.",
  ];
  const tomorrow = ms.pilotOver
    ? "The pilot has ended and everything has been sold. The final summary went to the investment head."
    : ms.sessionsLeft <= 1
      ? `The last trading day: anything the system buys is sold before the closing bell, so nothing is left open after the pilot.`
      : `The US market opens ${nextOpenIST} (India time). Any single buy is about ${cfg.buy_target_pct}% of the pilot, so about ${usd(oneBuy)} of your share, and it is sold within ${cfg.max_hold_days} trading days.`;

  return (
    <>
      <Nav role={role} on="family" />
      <main className="wrap">
        <div className="banner"><Icon name="info" size={18} /><div>Sample view. <span>The ownership split is illustrative ({SAMPLE_FAMILY.name} = {SAMPLE_FAMILY.pct}%; the 14 families total 100%). It is not real family data. Amounts are in US dollars.</span></div></div>
        <Hero
          statement={<>Your family&apos;s share is <em>{todayWord}</em> today. You own {SAMPLE_FAMILY.pct}% of the pilot.</>}
          value={usd(value)}
          caption={`${SAMPLE_FAMILY.name}'s share of the pilot, paper money (US dollars)`}
        >
          <Change lg value={total} pct={ov.totalPct} label="since the 14 Dec start" />
        </Hero>

        <Strip cols={3}>
          <Fact k="Today" v={signed(today)}><Change pct={ov.dayPct} /></Fact>
          <Fact k="Your part of the pilot" v={`${SAMPLE_FAMILY.pct}%`}><span>of {usd(ov.equity)} in total</span></Fact>
          <Fact k="Trades finished" v={stats.closed}><span>{stats.wins} made money</span></Fact>
        </Strip>

        <Section title="What happened this week">
          <div className="panel pad prose" style={{ maxWidth: "none" }}>
            {week.map((s, i) => <p key={i}>{s}</p>)}
          </div>
          <p className="pace"><b>What to expect tomorrow:</b> {tomorrow}</p>
        </Section>

        <Section title="Your share against the stock market" aside="since Monday 14 December">
          <ValueChart series={ov.series} bench={ov.spySeries} base={START_EQUITY} scale={share} label="Your share" from={ov.startMs} />
        </Section>

        <Section title="The rules the system cannot break">
          <RulesList rules={rulesList(cfg)} version={status.version} compact />
        </Section>

        <p className="note">Your family shares {SAMPLE_FAMILY.pct}% of every gain and every loss. Paper money only. Nothing here is investment advice.</p>
      </main>
    </>
  );
}
