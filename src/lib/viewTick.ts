import { after } from "next/server";
import { kvGet } from "./db";

/**
 * Backup scheduler: when someone opens a dashboard and no run has happened for 2 minutes
 * (cron-job.org and GitHub both late), start one AFTER the page is sent, so the viewer never waits.
 * The tick's database lock means this can never overlap or double-trade with the real schedulers.
 */
export function tickIfStale() {
  if (!process.env.VERCEL) return; // only the deployed app runs the backup, never a local preview
  after(async () => {
    try {
      const hb = await kvGet<{ at: string }>("heartbeat");
      if (hb && Date.now() - new Date(hb.at).getTime() < 2 * 60_000) return;
      const { runTick } = await import("./tick");
      await runTick({ budgetMs: 120_000 });
    } catch {
      // A backup must never break the page.
    }
  });
}
