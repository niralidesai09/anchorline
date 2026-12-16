import { requireView } from "@/lib/session";
import { overview, tradeStats, quietSummary, SAMPLE_FAMILY, FAMILIES, START_EQUITY, systemStatus, tickerItems } from "@/lib/dashboard";
import { marketState } from "@/lib/market";
import { rulesList } from "@/lib/config";
import { ValueChart, NotConnected, Icon, RulesList, Change, usd, pctS } from "../ui";
import { Shell, Lede, Grid, Panel, Kpi, Donut, Delta } from "../kit";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // room for the backup run started after the page is sent

export default async function Family() {
  const role = await requireView("family");
  let d;
  try {
    const [ov, stats, ms, status] = await Promise.all([overview(), tradeStats(), marketState(), systemStatus()]);
    d = { ov, stats, ms, status, quiet: await quietSummary(ms) };
  } catch (e) {
    return <Shell role={role} on="family"><NotConnected error={String((e as Error).message)} /></Shell>;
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
  const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${usd(Math.abs(n))}`;

  // Three plain sentences, built only from real numbers.
  const week: string[] = [
    Math.abs(total) < 0.5
      ? `Your family's share is still worth ${usd(start)}, the same as when the pilot started on Monday 14 December.`
      : `Your family's share has gone ${total > 0 ? "up" : "down"} ${usd(Math.abs(total))} since the pilot started on Monday 14 December, to ${usd(value)}.`,
    stats.closed + stats.open === 0
      ? quiet.total
        ? `The system has not bought anything yet. In its latest session it looked at ${quiet.total} news stories and none passed every safety check, so the money stayed in cash.`
        : "The system has not bought anything yet. It only buys when there is specific company news, and its first full trading session is the next one."
      : `The system has finished ${stats.closed} ${stats.closed === 1 ? "trade" : "trades"} (${stats.wins} made money) and has ${stats.open} still open.`,
    ov.spyPct !== null
      ? `Over the same days the US stock market (the S&P 500) moved ${pctS(ov.spyPct)}${stats.closed + stats.open === 0 ? ", while your share sat safely in cash" : ""}.`
      : "The comparison with the US stock market appears once its prices load.",
  ];
  const tomorrow = ms.pilotOver
    ? "The pilot has ended and everything has been sold. The final summary went to the investment head."
    : ms.sessionsLeft <= 1
      ? "The last trading day: anything the system buys is sold before the closing bell, so nothing is left open after the pilot."
      : `The US market opens ${nextOpenIST} (India time). Any single buy is about ${cfg.buy_target_pct}% of the pilot, so about ${usd(oneBuy)} of your share, and it is sold within ${cfg.max_hold_days} trading days.`;

  // The 14 sample families: Family 3 in the accent colour, the others in quiet steps of blue-grey.
  const shades = ["var(--muted-1)", "var(--muted-2)", "var(--muted-3)"];
  const parts = FAMILIES.map((f, i) => ({ label: f.name, value: f.pct, color: f.id === SAMPLE_FAMILY.id ? "var(--accent)" : shades[i % 3], note: `${f.pct}%` }));

  return (
    <Shell role={role} on="family" ticker={tickerItems(ov, ms, status.version, status.heartbeat?.at)}>
      <div className="banner" style={{ marginTop: 0, marginBottom: 14 }}><Icon name="info" size={18} /><div>Sample view. <span>The ownership split is illustrative ({SAMPLE_FAMILY.name} = {SAMPLE_FAMILY.pct}%; the 14 families total 100%). It is not real family data. Amounts are in US dollars.</span></div></div>
      <Lede kicker={`${SAMPLE_FAMILY.name} · your share of the pilot`}>
        Your family&apos;s share is <em>{todayWord}</em> today. You own {SAMPLE_FAMILY.pct}% of the pilot.
      </Lede>

      <Grid>
        <Kpi span={6} hero label={`${SAMPLE_FAMILY.name}'s share · paper money`} value={usd(value)} accent="var(--accent)" sub={<><Change value={total} pct={ov.totalPct} /> since 14 Dec</>} />
        <Kpi label="Today" value={signed(today)} accent={today > 0 ? "var(--up)" : today < 0 ? "var(--down)" : undefined} sub={<Delta pct={ov.dayPct} />} />
        <Kpi label="Trades finished" value={stats.closed} accent="var(--c-violet)" sub={<>{stats.wins} made money</>} />

        <Panel span={8} title="Your share against the stock market" aside="since Monday 14 December · US dollars">
          <ValueChart series={ov.series} bench={ov.spySeries} base={START_EQUITY} scale={share} label="Your share" from={ov.startMs} />
        </Panel>

        <Panel span={4} title="Who owns the pilot" aside="sample split, 14 families = 100%">
          <Donut label="Sample ownership of the pilot" center={`${SAMPLE_FAMILY.pct}%`} sub="your family" size={140}
            parts={parts}
            legend={[{ ...parts[SAMPLE_FAMILY.id - 1], label: `${SAMPLE_FAMILY.name} (you)` }, { label: "The other 13 families", value: 100 - SAMPLE_FAMILY.pct, color: "var(--muted-2)", note: `${100 - SAMPLE_FAMILY.pct}%` }]} />
          <p className="big-note">You share {SAMPLE_FAMILY.pct}% of every gain and every loss.</p>
        </Panel>

        <Panel span={6} title="What happened this week">
          <div className="prose">{week.map((s, i) => <p key={i}>{s}</p>)}</div>
        </Panel>

        <Panel span={6} title="What to expect tomorrow">
          <div className="prose"><p>{tomorrow}</p></div>
        </Panel>

        <Panel span={12} title="The rules the system cannot break">
          <RulesList rules={rulesList(cfg)} version={status.version} compact />
        </Panel>
      </Grid>

      <p className="note">Paper money only. Nothing here is investment advice.</p>
    </Shell>
  );
}
