// Run one scheduler tick locally against the PAPER account.
// Usage: npx tsx --env-file=.env.local scripts/tick-local.ts [--report]
import { runTick } from "../src/lib/tick";

runTick({ forceReport: process.argv.includes("--report") })
  .then((r) => {
    console.log(JSON.stringify(r, null, 2));
    process.exit(r.ok ? 0 : 1);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
