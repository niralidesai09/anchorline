import { NextResponse } from "next/server";
import { pulse } from "@/lib/live";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public heartbeat for the home page: the market, the last run and counts. Never a balance, a size or an address. */
export async function GET() {
  try {
    return NextResponse.json(await pulse(), { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "status unavailable" }, { status: 503 });
  }
}
