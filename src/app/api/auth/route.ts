import { NextRequest, NextResponse } from "next/server";
import { makeToken, ROLES, SESSION_COOKIE, type Role } from "@/lib/session";

export const runtime = "nodejs";

/** One-click demo access: /api/auth?role=karthik|family|anand, or ?logout=1 */
export async function GET(req: NextRequest) {
  const url = req.nextUrl.clone();
  if (req.nextUrl.searchParams.get("logout")) {
    url.pathname = "/login";
    url.search = "";
    const res = NextResponse.redirect(url, 303);
    res.cookies.delete(SESSION_COOKIE);
    return res;
  }
  const role = req.nextUrl.searchParams.get("role") as Role;
  if (!ROLES.includes(role)) return NextResponse.json({ error: "unknown role" }, { status: 400 });
  url.pathname = `/${role}`;
  url.search = "";
  const res = NextResponse.redirect(url, 303);
  res.cookies.set(SESSION_COOKIE, makeToken(role), { httpOnly: true, secure: url.protocol === "https:", sameSite: "lax", path: "/", maxAge: 7 * 86400 });
  return res;
}
