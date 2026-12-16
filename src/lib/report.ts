import { sql, currentConfig } from "./db";
import { alpaca } from "./alpaca";
import { KARTHIK_EMAIL, env } from "./env";
import { sendEmail, escapeHtml } from "./email";
import { PILOT_END, PILOT_START, type MarketState } from "./market";
import { rulesList } from "./config";
import { funnel, funnelSentence } from "./decisions";

const money = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const pct = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
const START_VALUE = Number(process.env.PILOT_START_EQUITY || 100_000);

const funnelSince = (since: Date) => funnel(null, since);

export async function buildReport(kind: "daily" | "final", sinceIso: string, todayIndex = -1) {
  const base = env.publicUrl();
  const acct = await alpaca.account();
  const equity = Number(acct.equity);
  const { version, config } = await currentConfig();
  const since = new Date(sinceIso);
  const bought = await sql()`select * from trades where entry_at >= ${since} and status in ('open','closed') order by entry_at`;
  const sold = await sql()`select * from trades where exit_at >= ${since} and status = 'closed' order by exit_at`;
  const open = await sql()`select * from trades where status = 'open' order by entry_at`;
  const allClosed = await sql()`select count(*)::int as n, coalesce(sum(pnl),0)::float as pnl, count(*) filter (where pnl > 0)::int as wins from trades where status = 'closed'`;
  const screened = await sql()`select count(*)::int as n from news_events where first_seen_at >= ${since} and symbol is not null`;
  const funnel = await sql()`select count(*)::int as ingested,
      count(*) filter (where stage <> 'new')::int as screened,
      count(*) filter (where debate is not null)::int as debated,
      count(*) filter (where (debate->'judge'->>'decision') = 'buy')::int as judged_buy,
      count(*) filter (where stage = 'traded')::int as traded
    from news_events where first_seen_at >= ${since} and symbol is not null`;
  const skips = await sql()`select symbol, reject_reason from news_events where first_seen_at >= ${since} and stage = 'skipped' and reject_reason like 'judge:%' order by first_seen_at desc limit 3`;
  const rules = await sql()`select version, change_summary, changed_by, created_at from config_versions where created_at >= ${since} and version > 1 order by version`;
  const trust = await sql()`select why from trust_changes where created_at >= ${since} order by id`;
  const cost = await sql()`select coalesce(sum(cost_usd),0)::float as c from llm_usage where created_at >= ${since}`;

  const L: string[] = [];
  const total = equity - START_VALUE;
  L.push(`Portfolio value: ${money(equity)} (${pct((total / START_VALUE) * 100)} since the pilot started with ${money(START_VALUE)}).`);
  L.push(`Completed trades so far: ${allClosed[0].n} (${allClosed[0].wins} made money), realised result ${money(allClosed[0].pnl)}.`);
  L.push("");
  if (!bought.length && !sold.length) {
    L.push(`QUIET SESSION: nothing was bought or sold.`);
    const f = funnel[0];
    const why = await funnelSince(since);
    if (!why.total && !f.screened) {
      L.push(`Why: no US session has been screened since the last report (the market was closed, or the system was not yet running), so there was nothing to act on. ${screened[0].n} company news items were read and wait for the next session.`);
    } else {
      L.push(`Why: ${funnelSentence(why)}`);
      L.push(`Funnel: ${f.ingested} company news items read -> ${f.screened} screened by AI -> ${f.debated} debated -> ${f.judged_buy} judged BUY -> ${f.traded} traded.`);
      if (skips.length) L.push(`Closest calls it turned down: ${skips.map((s) => `${s.symbol} (${String(s.reject_reason).replace(/^judge:\s*/, "").slice(0, 120)})`).join("; ")}.`);
    }
    L.push("");
  }
  if (bought.length) {
    L.push("BOUGHT");
    for (const t of bought) L.push(`- ${t.symbol}: ${t.qty} shares at $${Number(t.entry_price).toFixed(2)} (${money(t.qty * t.entry_price)}). Why: ${t.reason}${t.evidence_quote ? ` The news said: "${t.evidence_quote}".` : ""} News: ${t.headline} — ${t.url}${base ? ` Full trace: ${base}/trades/${t.id}` : ""}`);
    L.push("");
  }
  if (sold.length) {
    L.push("SOLD");
    for (const t of sold) L.push(`- ${t.symbol}: sold at $${Number(t.exit_price).toFixed(2)}, ${pct(t.return_pct)} (${money(t.pnl)}) vs S&P 500 ${pct(t.spy_return_pct)}. Reason: ${t.exit_reason}.`);
    L.push("");
  }
  if (open.length) {
    L.push("STILL OPEN");
    for (const t of open) {
      const day = todayIndex >= 0 && t.entry_day_index != null ? ` (day ${todayIndex - t.entry_day_index + 1} of ${config.max_hold_days})` : "";
      L.push(`- ${t.symbol}: bought ${String(t.entry_date)} at $${Number(t.entry_price).toFixed(2)}${day}. Plan: ${t.exit_plan}${base ? ` Full trace: ${base}/trades/${t.id}` : ""}`);
    }
    L.push("");
  }
  if (rules.length) {
    L.push("RULE CHANGES");
    for (const r of rules) L.push(`- v${r.version} by ${r.changed_by}: ${r.change_summary}`);
    L.push("");
  }
  if (trust.length) {
    L.push("WHAT THE SYSTEM LEARNED ABOUT ITS SOURCES");
    for (const t of trust) L.push(`- ${t.why}`);
    L.push("");
  }
  L.push(`RULES IN FORCE (version ${version})`);
  for (const r of rulesList(config)) L.push(`- ${r.rule}`);
  L.push("");
  L.push(`Cost of running the AI over this period: $${cost[0].c.toFixed(2)}.`);
  if (env.publicUrl()) L.push(`Dashboard: ${env.publicUrl()}`);
  L.push("");
  L.push("This is a paper-money pilot. Nothing here is investment advice.");
  L.push("— Anchorline pilot system");
  const text = L.join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;max-width:640px">${text
    .split("\n")
    .map((l) => (l === "" ? "<br>" : /^[A-Z ]+$/.test(l) || l.startsWith("QUIET") ? `<h3 style="margin:12px 0 4px">${escapeHtml(l)}</h3>` : `<div>${escapeHtml(l).replace(/(https?:\/\/\S+)/g, '<a href="$1">$1</a>')}</div>`))
    .join("")}</div>`;
  const d = new Date();
  const label = d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const subject = kind === "final" ? `Anchorline pilot — final summary (${label})` : `Anchorline daily report — ${label}`;
  return { subject, text, html };
}

/** Before each US open in the pilot window (08:30–09:25 ET), and once after the final close. */
export async function maybeSendReport(ms: MarketState, log: string[], force = false) {
  const { hour, minute } = { hour: Number(ms.now.toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false })) % 24, minute: ms.now.getUTCMinutes() };
  const minutesET = hour * 60 + minute;
  // 9:00 ET = 7:30 pm IST in December. Retries until 9:25 ET, still before the 9:30 open.
  const preOpen = ms.isTradingDay && ms.etDate >= PILOT_START && ms.etDate <= PILOT_END && minutesET >= 9 * 60 && minutesET <= 9 * 60 + 25;
  const final = ms.etDate === PILOT_END && minutesET >= 16 * 60 + 15;
  if (!force && !preOpen && !final) return;
  const key = final && !preOpen ? `final-${ms.etDate}` : ms.etDate;
  const reportDate = final && !preOpen ? "2099-01-01" : ms.etDate;
  // Exactly once per date: claim the row first (compare-and-set), then send. A second tick finds the claim and stops.
  if (!force) {
    const claimed = await sql()`insert into reports (report_date, subject, body, attempts) values (${reportDate}, 'claimed', '', 1)
      on conflict (report_date) do update set attempts = reports.attempts + 1
        where reports.sent_at is null and reports.attempts < 3 and reports.claimed_at < now() - interval '3 minutes'
      returning report_date`;
    if (!claimed.length) return;
  }
  const [last] = await sql()`select sent_at from reports where sent_at is not null order by sent_at desc limit 1`;
  const since = last?.sent_at ? new Date(last.sent_at).toISOString() : new Date(Date.now() - 36 * 3600_000).toISOString();
  const r = await buildReport(final && !preOpen ? "final" : "daily", since, ms.todayIndex);
  // A delivery error (bad login, connection refused) means nothing was sent: the claim stays unsent and a later
  // tick may retry, at most 3 attempts. Once Gmail accepts it, sent_at is set and it is never sent again.
  await sql()`update reports set claimed_at = now() where report_date = ${reportDate}`;
  try {
    await sendEmail({ to: KARTHIK_EMAIL, subject: r.subject, text: r.text, html: r.html });
  } catch (e) {
    await sql()`update reports set last_error = ${String((e as Error)?.message || e).slice(0, 300)}, recipient = ${KARTHIK_EMAIL}, subject = ${r.subject}, body = ${r.text} where report_date = ${reportDate}`.catch(() => {});
    throw e;
  }
  await sql()`insert into reports (report_date, sent_at, subject, body, recipient, last_error) values (${reportDate}, now(), ${r.subject}, ${r.text}, ${KARTHIK_EMAIL}, null)
    on conflict (report_date) do update set sent_at = now(), subject = excluded.subject, body = excluded.body, recipient = excluded.recipient, last_error = null`;
  log.push(`report sent (${key}): ${r.subject}`);
}
