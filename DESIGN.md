# Anchorline: design decisions, in the course's own frameworks

This note shows how the build answers the Term 2 frameworks (L1, L4, L6, L7, L8, L10) and how it carries over lessons from the All In Capital cases. The README explains what the system does; this explains why it is built this way.

## 1. Outcome before prompt (L1)

**Outcome requirement.** After each pilot session, Karthik can see, without opening the code, whether the portfolio grew *within the rules*, and check every single trade back to a real news item in under a minute.

It is measured in the world, not in the logs:

| Measure | Where it is checked |
|---|---|
| Portfolio value vs $100,000, and vs the S&P 500 over the same days | Alpaca account; Mr Anand's view |
| Rule breaches (10% cap, cash < $0, held past day 3, margin, shorting) must be **0** | Rule-check scoreboard, read live from the broker |
| Trades with no working news link must be **0** | Scoreboard; each trade's public page |
| At least 20 completed trades, none forced | Karthik's view; daily report funnel |

**The five pre-build decisions**

1. **Outcome**: grow the $100k inside the rules, with every trade checkable (above).
2. **Baseline**: the analyst routine the brief replaces takes about two hours a morning. For returns, the baseline is simply holding the S&P 500 (SPY) over the same days; every trade is scored against it.
3. **Workflow change**: Karthik moves from doing the research to *auditing* it. He reads one email a day and changes rules by replying, instead of picking stocks. The automation-bias risk (L1, Arjun's case) is handled by making every reason checkable: the exact quoted words, the link, and a saved copy of the article.
4. **Measurement plan**: market-adjusted return per trade, rule breaches, and missing links, all on the dashboard and in the report.
5. **Kill criteria**: the moment any of these fires, the system stops opening positions. It still sells what it holds.
   - The portfolio falls **8% below its starting value**: no new buys for the rest of the pilot (`pilot_drawdown_kill`).
   - It falls **3% in one day**: no new buys that day.
   - The daily AI budget is used up, or the news feed or the AI is down.
   - The operator sets `TRADING_HALT=true` (an emergency brake, see L8 below).

## 2. Should this be built, and what shape? (L1, L4, L6)

- **System type (L1).** This is a *workflow with two AI steps*, not an open-ended agent. The order of steps is fixed and can be drawn in advance: ingest, filter, score, debate, gate, execute, exit, learn, report. L6's rule applies: "Most problems are pipelines. Build the simpler thing." The AI decides *whether* to buy; plain code decides *how much* and *whether it is allowed*.
- **Data acquisition (L4).** Scraping is a last resort, so the system uses official structured feeds only:
  - the Alpaca News API (it carries Benzinga and the press-release wires);
  - SEC EDGAR's 8-K feed;
  - Federal Reserve, BLS and BEA RSS feeds.

  Nothing is scraped from a web page, so there is no bot-detection, terms-of-service or silent-breakage risk. SEC requests carry a contact User-Agent, as the SEC requires.
- **Loop limits (L4).** Every loop has a cap set before the build: at most 40 items triaged per run, 2 debates per run, 8 new trades a day, 3 tries per broker call, 3 report send attempts, and a run time budget. A run that hits a cap stops and leaves the rest for the next minute. Nothing loops silently.
- **State, not a scratchpad (L6).** The state of every trade lives in one place, the `trades` table. Its fields are fixed before the first run: status, entry and exit fills, exit reason, day index, stop, target. Each tick reads the broker's real positions and orders first (*reconcile*), then writes back. Nothing depends on memory between runs.

## 3. Tools, and what happens when one fails (L6)

Each external call was run through L6's two questions: would retrying plausibly help, and does anything downstream depend on it?

| Tool | Failure | What the system does |
|---|---|---|
| Alpaca: submit order | Timeout or 5xx (transient) | It retries with backoff plus jitter. Before any retry it looks the order up by its client order ID, so an order is **never placed twice**. |
| Alpaca: submit order | Rejected (permanent) | The trade is marked `failed` and the rejection is logged. No retry. |
| Alpaca: close position | Transient | Up to 3 tries in the same tick, then the next minute's tick tries again. Overdue positions are closed at the first chance. |
| Alpaca: clock or calendar | Unavailable | The tick fails closed: no buys, and an alert email goes out. Exits run on the next tick that can read the clock. |
| News feed | Down | **No new positions.** Exits still run. |
| Gemini (triage or debate) | Error, safety block, cut-off or invalid JSON, or budget reached | The SDK retries transient errors (3 attempts with backoff). After that, the news item counts as a SKIP. No trade without a valid verdict. |
| Judge's evidence quote | Not found word for word in the article | SKIP (code check, not AI). |
| Gmail: send report | Login or connection error | Up to 3 attempts, then an alert. Once Gmail accepts the report it is never re-sent. |
| Gmail: read inbox | Error | It is retried on the next minute. Rules stay as they are; nothing loosens. |

## 4. Evals: the test table (L7)

Each test is a fixed input with a stated standard and a pass/fail assertion, and each is tagged by severity. **Critical** rows are kill criteria: if one fails even once, the build does not ship. All are automated (`npx vitest run`, 75 tests).

| Decision point | Example test (input → expected) | Kind | Severity |
|---|---|---|---|
| Order size | 5,000 random proposals → never above 10%, never more than free cash | Hard | 🔴 Critical |
| Order size | Model asks for 50% → capped under 10% | Hard | 🔴 Critical |
| Cash | No free cash, or pending orders use it up → refused (no margin) | Hard | 🔴 Critical |
| Exits | Day 3 near the close → sell; overdue → sell now; final session → close all | Hard | 🔴 Critical |
| Exits | A sell can never exceed shares held (no shorting) | Hard | 🔴 Critical |
| Paper only | Live endpoint, or a non-`PK` key → refuses to start | Hard | 🔴 Critical |
| Paper only | Repo scan: only the executor can send orders; no live URL in code; no secrets or prompt files tracked | Hard | 🔴 Critical |
| Rule-change email | Spoofed From, look-alike domain, forged lower header, two From headers, wrong sender → ignored | Hard | 🔴 Critical |
| Rule-change email | Unknown key or out-of-range value (e.g. a 20% cap) → refused | Hard | 🔴 Critical |
| Evidence | Fabricated or paraphrased quote → SKIP | Hard | 🔴 Critical |
| Evidence | Prompt-injection text inside an article → treated as text, no effect | Hard (adversarial) | 🔴 Critical |
| Kill criteria | 8% drawdown, or `TRADING_HALT` → no new buys | Hard | 🔴 Critical |
| Buy filters | No link, reused event, non-equity, penny stock, illiquid, stale news, already moved, low confidence → refused | Hard | 🟡 High |
| Pacing | Daily loss limit, paused, market closed, too near the close, symbol already held, sector cap → refused | Hard | 🟡 High |
| Rule change | A valid change applies, and the gate follows it from that moment | Hard | 🟡 High |
| Learning | Beats SPY → trust up; same as SPY → no change; one huge trade moves trust < 0.1; trust stays in bounds | Hard | 🟡 High |
| Dedupe | Five outlets with one story → one event; different stories stay separate | Hard | ⚪ Low |

**Soft judgements.** These need an AI judge, which is the right tool for L7's second class of failure. They are whether triage rejected the right items, and whether a "buy" reason is sensible.

- Here a **code check** stands in for an AI judge where it can: the judge must quote the article word for word, and code verifies it.
- The reasoning itself is shown for human review on every trade's public page, together with the case for and against.
- **Known limitation, named rather than hidden (L7):** there is no separate-model LLM judge and no human audit sample yet. Karthik's daily review of the report is the human audit for the pilot.

## 5. Five questions before shipping (L8)

1. **Does it work?** The 75 automated tests above, plus live checks: a read-only connection check of the paper account and the news feed, and the first real paper order with its trade page.
2. **Is it safe?**
   - *What we send out:* only a news headline, summary and article excerpt, plus market prices. There is no personal data about anyone. Each prompt carries only what that step needs (L8's "send less").
   - *What is left lying around:* the database holds news and trades. It holds no personal data beyond the email log (sender address, subject, and whether the sender was authenticated).
   - *Who can do what:* the AI has **no tools**. It returns JSON that plain code validates. Only one module can place orders. Email can change only whitelisted settings within fixed bounds. Keys live in environment variables, never in Git, and a pre-commit hook blocks secret files.
3. **Can it handle real-world use?**
   - Broker calls retry with exponential backoff plus jitter.
   - A database lock stops overlapping runs.
   - Every run is idempotent: a duplicate scheduler call does nothing new.
   - A news burst is handled like L8's queue: items are stored as `new`, and each run works through a capped number.
4. **Can you operate it?**
   - A heartbeat every run, shown on the dashboard.
   - A failure alert email, at most one every 30 minutes.
   - The `runs` table records each run's steps and errors.
   - AI cost is logged per call and per day.
   - Two brakes:
     - the **emergency brake** `TRADING_HALT=true` in Vercel. It stops all new buys at once, and exits continue. This is the Knight Capital lesson: the brake has to be automatic, not "someone notices".
     - Karthik can **pause new buys by email**.
5. **Do the economics work?**
   - The cheap model (Gemini 3.5 Flash-Lite, $0.30 / $2.50 per million tokens) screens everything. The stronger model (Gemini 4 Hydrogen, $1.50 / $7.50) runs only on the few items that pass the free checks first: price, liquidity, freshness, not already moved, room in the rules.
   - A daily budget cap (default $5) stops new analysis, never exits.
   - Against a two-hour daily analyst routine, the AI cost is a few dollars a day.

## 6. Rent or own (L10)

Everything is rented:

- the models (Google Gemini via API),
- the broker (Alpaca paper),
- hosting (Vercel),
- the database (Neon),
- email (Gmail),
- the scheduler (cron-job.org, with GitHub Actions as backup).

That fits L10's test. The pilot is five trading days long, the volume is tiny, and none of these is where the advantage lies. Owning any of them (a fine-tuned model, a self-hosted server) would add cost and failure surface for no gain inside a week. What *is* owned is the part that is specific to Anchorline: the rules engine, the risk gate, the trust-learning formula and the trade records.

**Fine-tuning (Case 5).** It does not earn its place here. There is no labelled history of good and bad news trades to train on, the pilot is a week long, and the screening step costs cents a day. By Case 5's own brief, "stopping is a valid result": the system learns through source trust instead, which needs no training run.

## 7. Lessons carried over from All In Capital (Cases 3 and 5)

| All In Capital asked for | Anchorline's version |
|---|---|
| "Score against the thesis, criterion by criterion, with the source behind every claim" | Every check is recorded with a pass or fail and a detail line, shown on the trade's page. The buy reason carries the exact quoted words from the article, and code verifies them. |
| "What it couldn't find out" | Quiet days say why. The report shows how many items were read, screened, debated, judged BUY and traded, plus the closest calls it turned down. |
| "A correction should count for something next time" | Trust learning: each closed trade moves its source's trust, compared with the market. Every change is logged with a reason. |
| "I'll still see every outcome before anything is decided" | Karthik sees everything in the daily report and can pause new buys or change limits by email. Hard limits stay in code, and email cannot loosen them past fixed ceilings. |
| "Run it against our past decisions; tell me how often it disagrees" | Not built for this pilot. A replay over past news is the next step (see below). |

## 8. What is not built yet, and why

- **Replay or backtest mode** over past news, to measure disagreement with past outcomes before trusting the system (Kushal's test in Case 3). There was not enough time before the pilot started.
- **A separate-model LLM judge** with a human audit sample (L7). Today the checks are code assertions plus human review of each trade page.
- **Tracing with Langfuse or a gateway like Portkey** (L8). The `runs` and `llm_usage` tables cover cost, errors and steps for a pilot of this size.
