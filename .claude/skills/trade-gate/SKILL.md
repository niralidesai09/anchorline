---
name: trade-gate
description: The pilot's hard rules and the tests that prove them. Use before touching src/lib/riskGate.ts, executor.ts, config.ts or anything that can place, cancel or close an order.
---
# Trade gate

## Hard rules (plain code, never the model)
1. Paper endpoint only: `assertPaperOnly()` throws unless ALPACA_BASE_URL is https://paper-api.alpaca.markets.
2. Every buy names a news event and link (`news_link`, `event_not_reused`).
3. Sell within `max_hold_days` trading days counting the entry day; close everything 15 min before the final session's close (`planExits`). Positions with no trade record are closed.
4. No stock above `max_position_pct` (10%). Buy up to `buy_target_pct` (9%); trim drift above the cap.
5. Cash never below zero counting pending buys and a 1% slippage buffer; `cash` not `buying_power` (no margin). Sells never exceed shares held (no shorting). US equities only.
6. Plus: stop-loss and take-profit bracket on every buy, daily loss limit, sector cap, daily trade cap, entry window.

## Steps when changing it
1. Write or update a test in `tests/riskGate.test.ts` first.
2. Keep `evaluateBuy`/`planExits` pure. Only `executor.ts` may call order endpoints.
3. Orders stay idempotent: `client_order_id` = hash(event, symbol); DB unique keys back it up.

## Checks
- `npx vitest run` is green, including the 5,000-case fuzz test.
- `grep -n "submitOrder\|closePosition\|cancelOrder" src` shows calls only in executor.ts (and definitions in alpaca.ts).
