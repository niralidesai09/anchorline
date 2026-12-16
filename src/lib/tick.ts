import { ensureSchema, sql, kvGet, kvSet, withLock, currentConfig } from "./db";
import { marketState } from "./market";
import { reconcile, runExits, runEntries, setHeartbeat } from "./engine";
import { emailConfigured, sendEmail } from "./email";
import { processInbox } from "./inbox";
import { maybeSendReport } from "./report";
import { env } from "./env";

/**
 * One scheduler tick (called every minute). Order matters:
 * reconcile -> exits -> inbox (rule changes) -> entries -> report -> heartbeat.
 * Exits run even when news, the model or email fail.
 */
export async function runTick(opts: { budgetMs?: number; forceReport?: boolean } = {}) {
  const started = Date.now();
  const deadline = started + (opts.budgetMs ?? 200_000);
  await ensureSchema();
  const out = await withLock("anchorline-tick", async () => {
    const [run] = await sql()`insert into runs (kind) values ('tick') returning id`;
    const log: string[] = [];
    const errors: string[] = [];
    const step = async (name: string, fn: () => Promise<void>) => {
      try {
        await fn();
      } catch (e) {
        errors.push(`${name}: ${String((e as Error)?.message || e).slice(0, 300)}`);
      }
    };
    // Broker clock/calendar and the rules must load, or nothing safe can happen this run.
    // A failure here is still recorded, raises an alert and writes an unhealthy heartbeat.
    let ms: Awaited<ReturnType<typeof marketState>>;
    let config: Awaited<ReturnType<typeof currentConfig>>["config"];
    try {
      ms = await marketState();
      config = (await currentConfig()).config;
    } catch (e) {
      const msg = `startup: ${String((e as Error)?.message || e).slice(0, 300)}`;
      await sql()`update runs set finished_at = now(), ok = false, summary = ${"ERROR " + msg}, error = ${msg} where id = ${run.id}`;
      await setHeartbeat(false, msg).catch(() => {});
      await alert([msg]);
      return { ok: false, log, errors: [msg], marketOpen: false, ms: Date.now() - started };
    }

    await step("reconcile", () => reconcile(log));
    await step("exits", () => runExits(ms, config, log));
    if (emailConfigured()) {
      const lastInbox = (await kvGet<number>("last_inbox_check")) || 0;
      if (Date.now() - lastInbox > 60_000 || opts.forceReport) {
        await step("inbox", () => processInbox(log));
        await kvSet("last_inbox_check", Date.now());
        config = (await currentConfig()).config; // a rule change applies from this tick on
      }
    }
    await step("entries", () => runEntries(ms, config, log, deadline));
    if (emailConfigured()) await step("report", () => maybeSendReport(ms, log, !!opts.forceReport));
    await step("reconcile2", () => reconcile(log));

    // Problems the steps handled safely (no new buys) still count as failures, so they alert.
    const DEGRADED = /^(EXIT FAILED|main news feed down|triage failed|debate failed|Daily AI budget|reply not sent|BOUNCE)/;
    for (const l of log) if (DEGRADED.test(l)) errors.push(l.slice(0, 300));
    const ok = errors.length === 0;
    const summary = [...log, ...errors.map((e) => `ERROR ${e}`)].join("\n") || "idle";
    await sql()`update runs set finished_at = now(), ok = ${ok}, summary = ${summary.slice(0, 8000)}, error = ${errors.join("\n") || null} where id = ${run.id}`;
    await setHeartbeat(ok, `${ms.marketOpen ? "market open" : "market closed"}; ${log.length} events; ${errors.length} errors`);
    if (!ok) await alert(errors);
    // Keep the runs table small.
    await sql()`delete from runs where started_at < now() - interval '7 days'`;
    return { ok, log, errors, marketOpen: ms.marketOpen, ms: Date.now() - started };
  });
  return out.ran ? out.result! : { ok: true, log: ["another tick is running; skipped"], errors: [], marketOpen: false, ms: 0 };
}

async function alert(errors: string[]) {
  if (!emailConfigured()) return;
  const last = (await kvGet<number>("last_alert_at")) || 0;
  if (Date.now() - last < 30 * 60_000) return;
  await kvSet("last_alert_at", Date.now());
  await sendEmail({
    to: env.alertEmail(),
    subject: "Anchorline ALERT: a scheduled run had errors",
    text: `The pilot hit errors in its last run. Exits still run each minute.\n\n${errors.join("\n")}\n\n${env.publicUrl() ? env.publicUrl() + "/karthik" : ""}`,
  }).catch(() => {});
}
