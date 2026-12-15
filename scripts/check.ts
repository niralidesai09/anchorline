// Read-only connection check. Prints status, never secret values. Places no orders.
// Usage: npx tsx --env-file=.env.local scripts/check.ts
import { alpaca } from "../src/lib/alpaca";
import { ensureSchema, currentConfig } from "../src/lib/db";
import { marketState } from "../src/lib/market";

async function main() {
  const out: Record<string, string> = {};
  try {
    const a = await alpaca.account();
    out.alpaca = `OK paper account ${a.status}, equity $${Number(a.equity).toFixed(2)}, cash $${Number(a.cash).toFixed(2)}, multiplier ${a.multiplier}, shorting ${a.shorting_enabled}`;
    const ms = await marketState();
    out.market = `ET date ${ms.etDate}, open=${ms.marketOpen}, trading day index ${ms.todayIndex}, final session=${ms.isFinalSession}, next open ${ms.nextOpen.toISOString()}`;
    const n = await alpaca.news(new Date(Date.now() - 6 * 3600_000).toISOString(), 10);
    out.news = `OK ${n.length} recent articles`;
  } catch (e) {
    out.alpaca = `FAILED: ${(e as Error).message.slice(0, 200)}`;
  }
  try {
    await ensureSchema();
    const c = await currentConfig();
    out.database = `OK, rules version ${c.version}`;
  } catch (e) {
    out.database = `FAILED: ${(e as Error).message.slice(0, 200)}`;
  }
  out.anthropic = process.env.ANTHROPIC_API_KEY ? "key present" : "MISSING";
  out.gmail = process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD ? "credentials present" : "MISSING";
  console.log(JSON.stringify(out, null, 2));
  process.exit(0);
}
main();
