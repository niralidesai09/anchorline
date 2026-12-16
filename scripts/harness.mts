/**
 * End-to-end checks against a deployed copy. No secrets needed: it tests only what an outsider can reach.
 *   npx tsx scripts/harness.mts https://anchorline-drab.vercel.app
 */
const base = (process.argv[2] || "https://anchorline-drab.vercel.app").replace(/\/$/, "");
let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const get = (path: string, cookie = "", init: RequestInit = {}) =>
  fetch(base + path, { redirect: "manual", ...init, headers: { ...(cookie ? { cookie } : {}), ...(init.headers || {}) } });
const visibleText = (html: string) => html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]+>/g, " ");

// 1. Link opens
let t = Date.now();
let r = await get("/login");
check("login page opens without a password", r.status === 200, `${r.status}, ${Date.now() - t} ms`);
check("login page loads in under 3 s", Date.now() - t < 3000);
r = await get("/");
const home = r.status === 200 ? await r.text() : "";
check("home page opens without signing in", r.status === 200 && home.includes("Component map") && home.includes("Nine checks"));
check("home page shows no balance or address", !/\$(?!100,000)\d{1,3}(,\d{3})+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/.test(home.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ")));
r = await get("/api/pulse");
check("live pulse answers without signing in", r.status === 200);
r = await get("/api/live");
check("live holdings refused without a session", r.status === 401);

// 2. Server-side access control
for (const view of ["karthik", "family", "anand"]) {
  r = await get(`/${view}`);
  check(`/${view} refused without a session`, r.status >= 300 && r.status < 400);
}
const cookies: Record<string, string> = {};
for (const role of ["karthik", "family", "anand"]) {
  r = await get(`/api/auth?role=${role}`);
  cookies[role] = (r.headers.get("set-cookie") || "").split(";")[0];
  check(`one-click demo login works for ${role}`, r.status === 303 && !!cookies[role]);
}
for (const role of ["karthik", "family", "anand"]) {
  for (const view of ["karthik", "family", "anand"]) {
    const allowed = role === "karthik" || role === view;
    t = Date.now();
    r = await get(`/${view}`, cookies[role]);
    const html = r.status === 200 ? await r.text() : "";
    if (allowed) {
      const text = visibleText(html);
      check(`${role} can open /${view}`, r.status === 200, `${Date.now() - t} ms`);
      check(`/${view} shows no NaN/undefined/error text`, !/\bNaN\b|\bundefined\b|Application error/.test(text));
    } else {
      check(`${role} is refused /${view}`, r.status >= 300 && r.status < 400);
    }
  }
}
r = await get("/karthik", "anc_session=karthik.forged.signature");
check("a forged session cookie is refused", r.status >= 300 && r.status < 400);
r = await get("/api/auth?role=admin");
check("an unknown role is refused", r.status === 400);

// 3. Scheduler endpoint is locked
r = await get("/api/tick");
check("tick refused without the secret", r.status === 401);
r = await get("/api/tick", "", { headers: { authorization: "Bearer wrong" } });
check("tick refused with a wrong secret", r.status === 401);
r = await get("/api/tick?key=wrong");
check("tick never accepts a secret in the URL", r.status === 401);

// 4. Health: database, broker, calendar, email, AI, scheduler
r = await get("/api/health");
const h = (await r.json().catch(() => null)) as { ok: boolean; checks: Record<string, { ok: boolean; detail: string }> } | null;
check("health endpoint answers JSON", !!h);
for (const [name, c] of Object.entries(h?.checks || {})) check(`health: ${name}`, c.ok, c.detail);
check("health output contains no email address or key", !/@|PK[A-Z0-9]{8}|AIza/.test(JSON.stringify(h)));

// 5. Trade trace pages fail safely
r = await get("/trades/not-a-trade");
check("bad trade id gives 404, not a crash", r.status === 404);
r = await get("/.env");
check("/.env is not served", r.status === 404);

console.log(`\n${failed ? `${failed} check(s) FAILED` : "All checks passed"} against ${base}`);
process.exit(failed ? 1 : 0);
