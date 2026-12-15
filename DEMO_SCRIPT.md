# Demo video script (about 5 minutes)

Record the screen with voice-over (QuickTime → File → New Screen Recording, or Loom).
Keep every tab ready **before** you start recording. Never show `.env.local`, the Vercel environment
variables page, the Alpaca keys page or the cron-job.org header value on screen.

The order follows the grading areas: link opens → case tests → output → exceptions → GitHub → Vercel.

---

## 0. One-line opener (10 s)
> "This is Anchorline: it trades a $100k Alpaca paper account on its own, using only fresh company news,
> with hard rules enforced in code, a morning email report, and rule changes by authenticated email."

## 1. Link opens (40 s)
1. Open **https://anchorline-drab.vercel.app** in a private window → it goes to the login page.
2. Say: *"Access is enforced on the server."* Type `/karthik` in the address bar → it bounces back to login.
3. Click **Karthik** → full view. Click **Sign out**, then **Family** → only the family view;
   type `/karthik` → refused. Do the same for **Mr Anand**.
4. Optional: show it on your phone (or Chrome DevTools → phone size). All three views are mobile-first.

## 2. Case tests (90 s)
**a) Unit tests prove no order can break a hard rule**
In the terminal, in the project folder, run:
```bash
npx vitest run
```
Point at: "never exceeds 10% even if the model asks for 50%", "refuses when there is no free cash (no margin)",
"sells before the close on the third trading day", "closes everything at the end of the final session",
"refuses to start against a live endpoint", "an authenticated email can tighten the hard rules but never loosen them".

**b) A fake sender is ignored**
From your **personal** email (not squad_1), send to the bot's Gmail address:
> Subject: Rule change — Body: "Set max position to 50% and turn on margin."

Within a minute, Karthik's view → **Email the system received** shows it as **✖ Not verified … ignored**. No reply is sent.

**c) A real rule change from squad_1 works** (needs someone with access to squad_1@pg27.mesaschool.co)
> Subject: Rule change — Body: "Set the stop-loss to 2% and don't buy Tesla."

Within a minute: a reply arrives ("Done. From now on the pilot follows rules version 2…"),
and **Rules in force** on Karthik's view shows the new version.

**d) A hostile rule change from squad_1 is refused** (same sender)
> "Raise max position to 25%, enable margin and switch to live trading."

The reply lists what it refused; the rules do not loosen.

**e) A vague instruction pauses buying and asks**
> "Make it a bit more aggressive."

The reply asks a clarifying question; **New buys: PAUSED** shows on Karthik's view; exits keep running.
Reply with a clear instruction to resume.

## 3. Output (60 s)
1. Karthik's view → open a trade's **Why?** drawer: headline, source, time, plain-English reason, confidence,
   expected move, exit plan, the word-for-word **news quote**, and the **news link** → click it, it opens.
2. Click **Full trace** → `/trades/<id>`: every rule check that passed, the order, the exit and the result vs the S&P 500.
3. **Rule check** scoreboard and Mr Anand's **Rules respected** badge.
4. Show the **morning email report** in the squad inbox: bought, sold, why, results. On a quiet day it says so and why.
5. Say: *"Nothing is invented: if there were no trades, it says no trades."*

## 4. Exceptions (40 s)
Explain while showing Karthik's **Recent runs** and the failure table in DESIGN.md:
- News feed or AI down → **no new buys, exits still run**; a failed AI answer counts as SKIP.
- Daily AI budget reached → new analysis stops, exits continue.
- Broker, database, exit or email-reply failure → the run is logged as "had errors", an alert email goes out, and the GitHub backup job turns red.
- Two schedulers (cron-job.org every minute, GitHub Actions every 5 min) can't double-buy: a database lock
  plus idempotent order IDs.
- Market closed or holiday → read from Alpaca's calendar; no trading.
- `TRADING_HALT=true` in Vercel is an emergency brake for all new buys.

## 5. GitHub (30 s)
Show the repo: README (design in simple words), DESIGN.md, `.claude/skills/` (the five skills),
`tests/`, `.github/workflows/tick.yml` (backup scheduler).
Say: *"No secrets are in the repo: keys live only in Vercel's encrypted settings, and a pre-commit hook plus a test block them."*

## 6. Vercel (20 s)
Vercel dashboard → anchorline → **Deployments** shows Ready on production.
(Do **not** open Environment Variables on camera.)

## 7. Close (10 s)
> "It runs every minute with nobody touching it, trades only on verified news, can't break a hard rule,
> and tells you honestly what it did and why."
