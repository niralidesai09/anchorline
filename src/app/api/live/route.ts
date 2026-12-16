import { NextResponse } from "next/server";
import { currentRole } from "@/lib/session";
import { liveBook } from "@/lib/live";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Live holdings and activity for the Desk and the Owner view. Needs a signed-in Karthik or Mr Anand session. */
export async function GET() {
  const role = await currentRole();
  if (role !== "karthik" && role !== "anand") return NextResponse.json({ error: "sign in first" }, { status: 401 });
  try {
    return NextResponse.json(await liveBook(), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: String((e as Error).message).replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g, "•••").slice(0, 160) }, { status: 503 });
  }
}
