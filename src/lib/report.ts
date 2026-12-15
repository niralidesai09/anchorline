import { sql, currentConfig } from "./db";
import { alpaca } from "./alpaca";
import { KARTHIK_EMAIL, env } from "./env";
import { sendEmail, escapeHtml } from "./email";
import { PILOT_END, PILOT_START, type MarketState } from "./market";

const money = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const pct = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
const START_VALUE = 100_000;

export async function buildReport(kind: "daily" | "final", sinceIso: string) {
  const acct = await alpaca.account();
  const equity = Number(acct.equity);
  const { version, config } = await currentConfig();
  const since = new Date(sinceIso);
  const bought = await sql()`select * from trades where entry_at >= ${since} and status in ('open','closed') order by entry_at`;
  const sold = await sql()`select * from trades where exit_at >= ${since} and status = 'closed' order by exit_at`;
  const open = await sql()`select * from trades where status = 'open' order by entry_at`;
  const allClosed = await sql()`select count(*)::int as n, coalesce(sum(pnl),0)::float as pnl, count(*) filter (where pnl > 0)::int as wins from trades where status = 'closed'`;
  const screened = await sql()`select count(*)::int as n from news_events where first_seen_at >= ${since} and symbol is not null`;
  const skips = await sql()`select symbol, reject_reason from news_events where first_seen_at >= ${since} and stage = 'skipped' and reject_reason like 'judge:%' order by first_seen_at desc limit 3`;
  const rules = await sql()`select version, change_summary, changed_by, created_at from config_versions where created_at >= ${since} and version > 1 order by version`;
  const trust = await sql()`select why from trust_changes where created_at >= ${since} order by id`;
  const cost = await sql()`select coalesce(sum(cost_usd),0)::float as c from llm_usage where created_at >= ${since}`;

  const L: string[] = [];
  const total = equity - START_VALUE;
  L.push(`Portfolio value: ${money(equity)} (${pct((total / START_VALUE) * 100)} since the pilot started with $100,000).`);
  L.push(`Completed trades so far: ${allClosed[0].n} (${allClosed[0].wins} made money), realised result ${money(allClosed[0].pnl)}.`);
  L.push("");
  if (!bought.length && !sold.length) {
    L.push(`QUIET SESSION: nothing was bought or sold.`);
    L.push(`Why: the system screened ${screened[0].n} news items and none passed every check (fresh, specific, material, not already priced in, within the rules).` +
      (skips.length ? ` Closest calls it turned down: ${skips.map((s) => `${s.symbol} (${String(s.reject_reason).replace(/^judge:\s*/, "").slice(0, 120)})`).join("; ")}.` : ""));
    L.push("");
  }
  if (bought.length) {
    L.push("BOUGHT");
    for (const t of bought) L.push(`- ${t.symbol}: ${t.qty} shares at $${Number(t.entry_price).toFixed(2)} (${money(t.qty * t.entry_price)}). Why: ${t.reason} News: ${t.headline} — ${t.url}`);
    L.push("");
  }
  if (sold.length) {
    L.push("SOLD");
    for (const t of sold) L.push(`- ${t.symbol}: sold at $${Number(t.exit_price).toFixed(2)}, ${pct(t.return_pct)} (${money(t.pnl)}) vs S&P 500 ${pct(t.spy_return_pct)}. Reason: ${t.exit_reason}.`);
    L.push("");
  }
  if (open.length) {
    L.push("STILL OPEN");
    for (const t of open) L.push(`- ${t.symbol}: bought ${String(t.entry_date)} at $${Number(t.entry_price).toFixed(2)}. Plan: ${t.exit_plan}`);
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
  L.push(`Rules in force (v${version}): max ${config.max_position_pct}% per stock, sell within ${config.max_hold_days} trading days, stop-loss ${config.stop_loss_pct}%, take-profit ${config.take_profit_pct}%, new buys ${config.trading_paused ? "PAUSED" : "allowed"}.`);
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
  const preOpen = ms.isTradingDay && ms.etDate >= PILOT_START && ms.etDate <= PILOT_END && minutesET >= 8 * 60 + 30 && minutesET <= 9 * 60 + 25;
  const final = ms.etDate === PILOT_END && minutesET >= 16 * 60 + 15;
  if (!force && !preOpen && !final) return;
  const key = final && !preOpen ? `final-${ms.etDate}` : ms.etDate;
  const reportDate = final && !preOpen ? "2099-01-01" : ms.etDate;
  const existing = await sql()`select sent_at from reports where report_date = ${reportDate}`;
  if (existing.length && existing[0].sent_at && !force) return;
  const [last] = await sql()`select sent_at from reports where sent_at is not null order by sent_at desc limit 1`;
  const since = last?.sent_at ? new Date(last.sent_at).toISOString() : new Date(Date.now() - 36 * 3600_000).toISOString();
  const r = await buildReport(final && !preOpen ? "final" : "daily", since);
  await sendEmail({ to: KARTHIK_EMAIL, subject: r.subject, text: r.text, html: r.html });
  await sql()`insert into reports (report_date, sent_at, subject, body) values (${reportDate}, now(), ${r.subject}, ${r.text})
    on conflict (report_date) do update set sent_at = now(), subject = excluded.subject, body = excluded.body`;
  log.push(`report sent (${key}): ${r.subject}`);
}
