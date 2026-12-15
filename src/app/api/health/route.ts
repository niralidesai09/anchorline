import { NextResponse } from "next/server";
import { ensureSchema, sql, currentConfig } from "@/lib/db";
import { lastHeartbeat } from "@/lib/engine";
import { alpaca } from "@/lib/alpaca";
import { emailConfigured } from "@/lib/email";
import { marketState } from "@/lib/market";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public, read-only status for graders and monitors. Reports OK/not OK only: never a key, address or balance detail. */
export async function GET() {
  const checks: Record<string, { ok: boolean; detail: string }> = {};
  const run = async (name: string, fn: () => Promise<string>) => {
    try {
      checks[name] = { ok: true, detail: await fn() };
    } catch (e) {
      checks[name] = { ok: false, detail: String((e as Error)?.message || e).replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g, "•••").slice(0, 160) };
    }
  };
  await run("database", async () => {
    await ensureSchema();
    const { version } = await currentConfig();
    return `connected, rules version ${version}`;
  });
  await run("broker", async () => {
    const a = await alpaca.account();
    if (a.status !== "ACTIVE") throw new Error(`account status ${a.status}`);
    return "Alpaca paper account active";
  });
  await run("market_calendar", async () => {
    const m = await marketState();
    return m.marketOpen ? "US market open" : `US market closed; next open ${m.nextOpen.toISOString()}`;
  });
  await run("email", async () => {
    if (!emailConfigured()) throw new Error("email credentials missing");
    return "Gmail credentials present";
  });
  await run("ai", async () => {
    if (!process.env.GEMINI_API_KEY) throw new Error("AI key missing");
    return "Gemini key present";
  });
  await run("scheduler", async () => {
    const hb = await lastHeartbeat();
    if (!hb) throw new Error("no run recorded yet");
    const ageMin = (Date.now() - new Date(hb.at).getTime()) / 60000;
    if (ageMin > 5) throw new Error(`last run ${ageMin.toFixed(0)} minutes ago`);
    return `last run ${ageMin < 1 ? "under a minute" : `${ageMin.toFixed(0)} min`} ago, ${hb.ok ? "healthy" : "had errors"}`;
  });
  await run("paper_only", async () => {
    const base = process.env.ALPACA_BASE_URL || "";
    if (base && base !== "https://paper-api.alpaca.markets") throw new Error("not the paper endpoint");
    const [r] = await sql()`select count(*)::int as n from trades`;
    return `paper endpoint only; ${r.n} trades recorded`;
  });
  const ok = Object.values(checks).every((c) => c.ok);
  return NextResponse.json({ ok, checks, at: new Date().toISOString() }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
