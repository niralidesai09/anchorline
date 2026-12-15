import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runTick } from "@/lib/tick";
import { env } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorized(req: NextRequest) {
  const given =
    // Header only: a secret in the URL would end up in request logs.
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
  const want = env.cronSecret();
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const r = await runTick({ forceReport: req.nextUrl.searchParams.get("report") === "now" });
    // 200 even when a step had errors: those are recorded, alerted and shown on the dashboard.
    // Repeated 500s would make cron-job.org switch the job off, which is worse than any single error.
    return NextResponse.json(r, { status: 200 });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String((e as Error).message || e).slice(0, 500) }, { status: 500 });
  }
}
export const GET = handle;
export const POST = handle;
