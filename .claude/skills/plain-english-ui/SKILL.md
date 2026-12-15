---
name: plain-english-ui
description: Wording and layout standards for the Anchorline dashboard and emails. Use when editing anything under src/app or report.ts.
---
# Plain-English UI

## Standards
- Each view opens with ONE sentence a non-trader understands in 10 seconds ("Your money is up $X today. 3 trades are open.").
- Big numbers, few of them. One main chart per screen.
- Green/red always come with a sign AND a word (▲ Up / ▼ Down, + / −). Never colour alone.
- Words over jargon: "sold within three trading days", not "max holding period T+2".
- Mobile first: single column, grid widens at 720px. Tap targets >= 40px.
- Sample data is labelled as sample (family ownership split).
- Every trade has a "Why?" drawer: news headline + working link, reason, confidence, exit plan, for/against, result vs S&P 500.

## Checks
- Open /karthik, /family, /anand at 375px width: no horizontal scroll, lede sentence visible without scrolling.
