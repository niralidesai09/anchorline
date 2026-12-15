import { tickIfStale } from "./viewTick";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { env } from "./env";

export type Role = "karthik" | "family" | "anand";
export const ROLES: Role[] = ["karthik", "family", "anand"];
const COOKIE = "anc_session";

/** Which pages each role may open. Karthik sees everything; others see only their own view. */
export const ACCESS: Record<Role, Role[]> = { karthik: ["karthik", "family", "anand"], family: ["family"], anand: ["anand"] };

const sign = (payload: string) => createHmac("sha256", env.sessionSecret()).update(payload).digest("base64url");

export function makeToken(role: Role) {
  const payload = `${role}.${Date.now() + 7 * 86400_000}`;
  return `${payload}.${sign(payload)}`;
}

export function readToken(token: string | undefined): Role | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [role, exp, sig] = parts;
  const expected = Buffer.from(sign(`${role}.${exp}`));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  if (Number(exp) < Date.now()) return null;
  return ROLES.includes(role as Role) ? (role as Role) : null;
}

export async function currentRole(): Promise<Role | null> {
  const c = await cookies();
  return readToken(c.get(COOKIE)?.value);
}

/** Server-side guard used at the top of every protected page. */
export async function requireView(view: Role): Promise<Role> {
  const role = await currentRole();
  if (!role || !ACCESS[role].includes(view)) redirect(`/login?need=${view}`);
  tickIfStale();
  return role;
}

export const SESSION_COOKIE = COOKIE;
