// One-off, run once on 16 Dec 2026 before the first trade: records the pacing rules as a new
// rules version, so the change is visible in the version history (never edits an old version).
// Usage: npx tsx --env-file=.env.local scripts/pacing-v2.ts
import { ensureSchema, currentConfig, sql } from "../src/lib/db";
import { DEFAULT_CONFIG, normalizeConfig } from "../src/lib/config";

async function main() {
  await ensureSchema();
  const { version, config } = await currentConfig();
  const keys = ["buy_target_pct", "max_open_positions", "max_new_trades_per_day", "max_hold_days", "stop_loss_pct", "take_profit_pct", "max_news_age_minutes"] as const;
  const next = normalizeConfig({ ...config, ...Object.fromEntries(keys.map((k) => [k, DEFAULT_CONFIG[k]])) });
  const diff = keys.filter((k) => config[k] !== next[k]).map((k) => `${k} ${config[k]} → ${next[k]}`);
  if (!diff.length) return console.log(`v${version} already has the pacing rules; nothing to do`);
  const summary = `Pacing update by the build team before the first trade (3 sessions left for ~20 completed trades): ~4.5% per position, up to 12 open and 10 new a day, ` +
    `sold by the close of the next trading day at the latest, stop-loss 2.5% / take-profit 4%, news counts as fresh for 3 hours. The 8% whole-pilot stop is removed; ` +
    `the daily safety stop stays. Hard limits unchanged (10% per stock, 3 trading days, no margin or shorting). Changes: ${diff.join(", ")}`;
  const [r] = await sql()`insert into config_versions (config, changed_by, change_summary) values (${sql().json(next as never)}, 'build team', ${summary}) returning version`;
  console.log(`saved rules v${r.version}: ${diff.join(", ")}`);
  await sql().end();
}
main();
