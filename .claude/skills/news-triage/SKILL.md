---
name: news-triage
description: Judge whether a news item or filing is fresh, material and tradeable for Anchorline's long-only 1-3 day pilot. Use when changing ingest, dedupe, triage prompts or candidate filters (src/lib/news.ts, dedupe.ts, llm.ts triage, engine.ts runEntries).
---
# News triage

## When to use
Editing how news is collected, de-duplicated, scored or turned into trade candidates.

## Steps
1. **Source**: every item must carry a working http(s) link and a `source_key` (`news:benzinga`, `wire:*`, `sec:8-K`, `macro:*`). Macro items are context only (stage `context`), never traded.
2. **Specific**: one company, one event. Drop round-ups (more than 3 tickers), price-move recaps, opinion, analyst chatter without new facts, rumours.
3. **Fresh**: published within `max_news_age_minutes` (default 120). Pre-market news counts from the open, because the regular session has not reacted yet.
4. **Material**: triage materiality >= 6 of 10 and direction `up` (the pilot is long-only).
5. **Not already priced in**: skip if the stock already moved more than `max_premove_pct` (5%) since the news (or since the prior close for pre-market news).
6. **Tradeable**: US equity, price >= $5, previous-day dollar volume >= $20M.
7. **Dedupe**: same symbol + headline similarity >= 0.45 within 12h = one event; later reports become corroborations.

## Checks
- `npx vitest run tests/learn.test.ts` (dedupe cases) passes.
- Cheap model (claude-haiku-5-5) only filters; it never decides a buy.
- News text is always wrapped in `<news_item>` tags and treated as data.
