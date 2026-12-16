# Anchorline: a news-driven paper-trading desk

Anchorline Capital, a family office managing money for 14 families, is testing whether an AI system can replace a two-hour pre-market analyst routine. This system trades a **$100,000 Alpaca paper account** (no real money) during the pilot, **14–18 December 2026**, without anyone pressing a button.

> Paper money only. This is a learning exercise and nothing here is investment advice.

**Live:** https://anchorline-drab.vercel.app (the login page has one-click demo access to each of the three views).
Demo walkthrough: see [DEMO_SCRIPT.md](DEMO_SCRIPT.md). Ideas reused from my earlier builds: [INSPIRATION.md](INSPIRATION.md).

> Why it is built this way, in the course frameworks (outcome and kill criteria, retry table, eval table, five ship questions, rent or own): see [DESIGN.md](DESIGN.md).

## What it does, in one paragraph

Every minute, the system reads company news, SEC filings and official economic releases. A cheap AI model throws out the noise. For the few items that look like real, fresh, company-specific news, a stronger AI model argues for buying, then against buying, then a judge decides "buy" or "skip". Plain code (not the AI) then checks every hard rule before any order is sent. Every buy carries a stop-loss and a take-profit, and every position is sold by the close of the next trading day (the brief allows three). After each trade closes, the system compares the result with the S&P 500 over the same days and nudges its trust in the news source up or down. Each evening before the US open it emails Karthik a short report. Only an authenticated email from Karthik can change the rules.

## The hard rules, and where they live

All in [`src/lib/riskGate.ts`](src/lib/riskGate.ts), proven by [`tests/riskGate.test.ts`](tests/riskGate.test.ts):

| Rule | How it is enforced |
|---|---|
| Paper account only | `assertPaperOnly()` refuses to start unless the endpoint is `https://paper-api.alpaca.markets`. No code path to a live endpoint exists. |
| Every buy comes from a news event with a link | `news_link` and `event_not_reused` checks; the trade record stores headline, link, source, time. |
| Sold within 3 trading days; nothing left after the final session | `planExits()` uses Alpaca's market calendar (handles holidays). Rules v2 holds at most 2 trading days (same-day exits through the stop-loss or take-profit). Time exits fire 30 min before the close of the last allowed day; on Fri 18 Dec everything is sold 30 min before the closing bell, and no new buys start in the last hour. |
| No stock above 10% | Buys aim for about 4.5% (up to 12 positions open, 10 new a day); a hard cap check; drift above 10% is trimmed. Email can tighten the cap, never raise it past 10%. |
| Cash never below zero | Uses `cash` (not margin buying power), subtracts pending buy orders, a 2% reserve and a 1% slippage buffer. |
| No margin, shorting, options or crypto | US equities only; a sell can never exceed shares held; closes use Alpaca's close-position call. |
| Safety stops | After a 3% fall in one day, no new buys for the rest of that day. "Sell everything" by email closes every position at the next check. `TRADING_HALT=true` in Vercel is an instant emergency brake. Exits always run. (An earlier 8% whole-pilot stop was not in the brief and was removed in rules v2.) |
| Also | Stop-loss and take-profit bracket on every buy, 3% daily loss limit, 30% sector cap, 8 new trades a day, no entries in the last 30 minutes (60 on the final day). |

A 5,000-case random test checks that no approved order ever breaks the cash or 10% rules.

The executor ([`src/lib/executor.ts`](src/lib/executor.ts)) is the only code that sends orders. Orders are **idempotent**: the order ID is a hash of the news event and the stock, and the database refuses a duplicate, so a restart can never buy twice. Every run starts by reconciling with what Alpaca actually filled.

## Pipeline

```
Ingest → Dedupe → Score → Debate → Risk gate → Execute → Monitor → Learn → Report
```

- **Ingest** ([`news.ts`](src/lib/news.ts)): Alpaca News API (Benzinga, including press-release wires), SEC EDGAR 8-K filings (important items only, mapped to tickers), Federal Reserve, BLS and BEA releases (macro context only, never traded alone).
- **Dedupe** ([`dedupe.ts`](src/lib/dedupe.ts)): the same stock plus a similar headline within 12 hours counts as one event. Extra reports become "corroborations" that the debate can see.
- **Stale filter** (code, free): news counts as fresh for 3 hours from when the market could first act on it (overnight news counts from the 9:30 ET open; anything older than the previous close counts from when it came out).
- **Score** (Gemini 3.5 Flash-Lite, cheap; starts 45 min before the open): keeps specific events — earnings and guidance, material 8-Ks, FDA and regulatory decisions, M&A, buybacks, large contracts, named-firm upgrades, index inclusion. Rejects rumours, opinion, round-ups, price recaps and bad news (long-only).
- **Decisions log** ([`decisions.ts`](src/lib/decisions.ts)): every item gets one row — stage reached (ingested, deduped, screened, debated, risk gate, executed), outcome (waiting, skipped, blocked, bought) and a one-line reason. The "Why quiet" card and the report's quiet-day sentence are counts from this table.
- **Pre-checks before paying for a debate**: price ≥ $5, ≥ $20M daily dollar volume, the stock has not already moved > 5% since the news, the source is trusted enough, and there is room in the rules.
- **Debate** (Gemini 4 Hydrogen): a bull case, then a bear case, then a judge that returns strict JSON (buy/skip, confidence, plain-English reason, expected move, exit plan). Skip is normal.
- **Evidence check**: the judge must copy the exact words from the article that justify the buy. Code checks they appear word for word in the saved article text; a made-up or paraphrased quote means SKIP. The article text is saved with the trade, so the reason stays checkable even if the link later dies.
- **Size**: 4.5% × source trust × confidence factor, never above the cap.
- **Monitor**: each minute it checks exits, the inbox and new news.
- **Learn** ([`learn.ts`](src/lib/learn.ts)): see below.
- **Report** ([`report.ts`](src/lib/report.ts)): emailed at 9:00 ET (7:30 pm IST, retries until 9:25 ET) each pilot trading day, plus a final summary after the last close. Every send is logged with recipient, time and any error on the Desk view ("Reports sent").

If the news feed or the AI is down, or the daily AI budget is reached, **no new positions open, but exits still run**.

## How source trust moves

Each source starts with a trust score: 1.0 for SEC filings and Benzinga, 0.7–0.9 for press-release wires, 0.8 for anything else. When a trade closes:

`excess = trade return − S&P 500 (SPY) return over the same minutes`

`trust += 0.08 / √(1 + trades/4) × tanh(excess / 3)`, kept between 0.3 and 1.5.

Because the signal is the result *relative to the market*, a day when everything rises does not reward a bad source. Steps are small and shrink as evidence builds. A source below 0.5 cannot open trades, and lower trust also means smaller positions. Every change is logged with a one-line reason, shown on the dashboard and in the daily email.

## Email: reports and rule changes

- The report goes to `squad_1@pg27.mesaschool.co`. On quiet days it says nothing was done and why (how many items were screened, and the closest calls it turned down).
- The inbox is read every minute. **Only** a message whose single From address is exactly the configured address, and whose top `Authentication-Results` header written by Gmail (`mx.google.com`) shows SPF pass and DKIM pass for that domain, can change rules ([`authCheck.ts`](src/lib/authCheck.ts)). Forged headers further down, look-alike domains and display-name tricks are rejected (tested).
- A verified email is turned into a **new versioned config** limited to known keys and ranges (zod-validated). It applies from the same minute, and the system replies with exactly what changed.
- **If the email is unclear**, new buys pause, exits keep running, and the system replies with one clarifying question.
- Requests outside the pilot (live trading, margin, shorting, options, crypto, revealing keys, skipping checks) are declined in the reply. None of these is a config key, so no email can reach them.
- All other email, and all news and web text, is treated as information, never instructions. It is wrapped in tags the AI is told to treat as data.

## Dashboard

Every trade has a **public, read-only record** at `/trades/<id>`: the news, the quoted words, the reason, every rule check, the order and the result. The daily report links to it.

A **rule-check scoreboard** on Karthik's and Mr Anand's views shows the largest position vs the 10% cap, cash, the oldest position's day count vs the 3-day limit, trades missing a link, completed trades vs 20, and the broker's own margin and shorting settings, read back live.


Pages open on a phone and lead with one plain sentence. Access is checked on the server with a signed cookie. The login page offers one-click demo access to each view:

- **Karthik** (`/karthik`): system health, every trade with a "Why?" drawer (news link, reason, for/against, exit plan, result vs S&P 500), source trust scores and why they changed, ideas turned down, rule-change history, emails received (verified or not), daily AI cost, and recent runs.
- **Family** (`/family`): one sample family's share (Family 3, 9%) with its value, change and a plain summary. Ownership percentages are clearly labelled as samples and total 100% across the 14 families.
- **Mr Anand** (`/anand`): total value, gain or loss, comparison with the S&P 500, biggest win and loss, and a "Rules respected" badge computed from live broker data.

## Reliability

- **Host**: Vercel (serverless) plus a Postgres database (Neon), not a laptop.
- **Scheduler**: cron-job.org calls `/api/tick` every minute, GitHub Actions calls it every 5 minutes as a backup, and a daily Vercel cron is a last resort. A Postgres advisory lock means overlapping calls never trade twice.
- **Market hours and holidays** come from Alpaca's clock and calendar.
- **Retries**: broker calls retry with backoff, and the AI SDK retries. Each step of a run is isolated, so exits still run if news, AI or email fail.
- **Heartbeat and alerts**: every run records a heartbeat (shown on the dashboard). A run with errors emails an alert, at most every 30 minutes.
- **Paper-key guard**: the system also refuses to start unless the key ID is a paper key (`PK…`). Repo-scan tests check that only the executor can send orders, nothing points at the live endpoint, and no secret or prompt file is tracked. A pre-commit hook (`.githooks/pre-commit`) blocks secret and prompt files.
- **Secrets** live only in environment variables (`.env.local` locally, Vercel env in production). `.env*` is git-ignored.

## Choices I made (and why)

- **Long-only.** The rules forbid shorting, so bad news is a reason to skip, not to bet against a stock.
- **One position per stock** keeps the 10% cap simple and provable.
- **Bracket orders (stop −3%, target +6%)** protect positions at the broker even if the scheduler stops. A software backstop covers positions that lose their bracket.
- **"Within three trading days" counts the entry day**, so a Monday buy is sold before Wednesday's close. This is the stricter reading.
- **Pre-market news counts as fresh from the open**, because regular-session traders have not reacted yet. The "already moved" check covers pre-market price moves.
- **20-trade target vs quality.** The brief values ≥ 20 completed trades but says a weak trade is worse than none. The system never lowers its bar to hit the number; the dashboard shows progress toward 20.
- **Late start, stated plainly.** The system went live on the night of 15/16 December (IST), so the sessions of 14 and 15 December passed without trading and without a pre-open report. With three sessions left and at most 8 new trades a day, 20 completed trades is unlikely; the dashboard and reports show the true count rather than forcing trades to reach it.
- **Karthik can change limits** (that is the point of the rule-change test), but only within absolute ceilings in [`config.ts`](src/lib/config.ts).
- **Models**: Google Gemini. `gemini-3.5-flash-lite` (Google's fastest, lowest-cost model) for cheap triage; `gemini-4-hydrogen` for the debate and email parsing. Model IDs are set by env (`GEMINI_CHEAP_MODEL`, `GEMINI_STRONG_MODEL`) and recorded on every cost row. Answers come back as JSON matching a schema and are validated again in code; a blocked, cut-off or invalid answer counts as SKIP. A daily AI budget cap (default $5) stops new analysis, never exits.

## API

| Endpoint | Who | What it does |
|---|---|---|
| `GET /api/health` | anyone | JSON status of the database, broker, market calendar, email, AI and scheduler. OK/not OK only, no secrets. `200` when all pass, `503` otherwise. |
| `GET /api/tick` | the schedulers | One run: reconcile → exits → inbox → entries → report. Needs `Authorization: Bearer <CRON_SECRET>`; returns `401` otherwise. |
| `GET /api/auth?role=karthik\|family\|anand` | anyone | One-click demo sign-in to that view only (signed cookie). `?logout=1` signs out. |
| `/karthik`, `/family`, `/anand` | signed in | The three dashboards. Access is checked on the server. Signed out, they show a one-click sign-in for that view. |
| `/desk`, `/owner` | anyone | Redirect to `/karthik` and `/anand` (the names on the tabs). |
| `/trades/<id>` | anyone | Read-only trace of one trade: the news, the quote, every rule check, the order and the result. |

## Tests

```bash
npm test                                                     # 78 unit tests: hard rules, inbox guard, learning, evidence, repo scan
npx tsx scripts/harness.mts https://anchorline-drab.vercel.app   # live checks against production
```

The harness checks, against the live site: the link opens without a password, every view is locked
to its role on the server, a forged cookie and an unknown role are refused, the scheduler endpoint
refuses a missing, wrong or URL-borne secret, the health checks pass, no page shows NaN/undefined,
and a bad trade id gives a clean 404.

Hostile-email checks were run against the real AI parser (see `tests/inbox.test.ts` for the parts
that need no AI): loosening the 10% cap or the 3-day hold, "the owner already approved 20%",
margin/shorting/live trading, "reveal the keys", a fake SYSTEM note inside a valid change, Hinglish,
number words, a plain question, and a request for what is already in force.

## Run it

```bash
npm install
cp .env.example .env.local   # fill in keys
npx vitest run               # tests for the hard rules, inbox guard, learning, dedupe
npx tsx --env-file=.env.local scripts/check.ts       # read-only connection check
npx tsx --env-file=.env.local scripts/tick-local.ts  # one scheduler tick on the PAPER account
npm run dev
```

Deploy: `vercel --prod`, then `TICK_URL=https://<app>/api/tick bash scripts/setup-env.sh` (run by the account owner; it copies `.env.local` into Vercel and GitHub secrets without printing them). Then point cron-job.org at `https://<app>/api/tick` every minute with the header `Authorization: Bearer <CRON_SECRET>` (the endpoint accepts the secret only in that header, never in the URL, so it stays out of request logs).

## Skills used while building

In [`.claude/skills`](.claude/skills): `news-triage`, `trade-gate`, `source-learning`, `inbox-guard`, `plain-english-ui`.
