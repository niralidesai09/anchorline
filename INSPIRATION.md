# What this build reused, and from where

Before the 16 Dec fix pass I read three of my earlier builds (read only: no keys, `.env` files or personal data were opened or copied, and no code was imported wholesale). These are the ideas Anchorline took, and where each one lives now.

| Idea | From | Where it is in Anchorline |
|---|---|---|
| Every decision keeps a plain reason with a fixed shape (signal, data, rule triggered, next step), so "why" is always answerable | **Freshroots** (`freshroots/exceptions.py` `_exc()`, `workflow.py` audit with a required reason) | The `decisions` table and `decide()` in [`src/lib/decisions.ts`](src/lib/decisions.ts): stage, outcome, category and a one-line reason for every news item |
| Funnel counts per reason, drawn as simple bars under a plain heading ("Why callers weren't a fit") | **Aangan Voice Desk** (`api/index.py` `stats()`, the `.barrow` bars in `public/index.html`) | The "Why quiet" card on the Desk view, and the quiet-day sentence in the daily report (`funnel()` / `funnelSentence()`) |
| A page subtitle that is one sentence of live counts | **Freshroots** (overview page subtitle) | "31 news items reviewed, 0 bought: 18 too old…" and the pace line "needs 20 more completed trades in 3 sessions" |
| Calm status chips: colour only on a small mark next to a word, red kept for real failures, no alarming "watch" state | **Freshroots** (`Kpi`, `Badge`), **Kargo Hiring** (`src/lib/status.ts` `STATUS_META`), **Aangan** (chips without red) | The rule board now has only "Held" and "Breach"; one green "All rules held" badge with a drawer; broker margin moved to a footnote |
| A sent-email log that shows "Sent · time IST · to", the full text, and the last error | **Kargo Hiring** (`src/lib/send.ts` sent_at / last_send_error, the composer's sent view) | `reports.recipient` and `reports.last_error`, and the "Reports sent" panel with an "Open this email" drawer |
| At-most-once sending by claiming a row before sending | **Kargo Hiring** (send lock with expiry) | Already in `maybeSendReport()` (claim, then send, at most 3 attempts); kept |
| Mobile tables turn into labelled rows rather than scrolling sideways | **Kargo Hiring** (board as list rows on small screens) | The trades table uses `data-label` cells that stack on phones (`.trades` in `globals.css`) |
| Errors that read like speech and say the data is safe | **Kargo Hiring** (`(app)/error.tsx`) | `NotConnected`: "This page cannot reach the trading system right now. Trading keeps running on its own schedule…" |
| `CRON_SECRET` bearer check on the scheduled route | **Aangan**, **Kargo** | Already the pattern in `/api/tick` (header only) |

Not found on this machine or my GitHub account: Groundswell, InSync Trips and Preflight (built with Mahek Gupta). Nothing from them is used here.

Neither earlier project read an email inbox, so the inbox guard ([`src/lib/inbox.ts`](src/lib/inbox.ts), [`src/lib/authCheck.ts`](src/lib/authCheck.ts)) has no earlier source.
