---
name: source-learning
description: How Anchorline's source trust scores move after each closed trade. Use when changing src/lib/learn.ts, sizing, or the trust display.
---
# Source learning

## Rule
- Every source starts at a default trust (1.0 for SEC 8-K and Benzinga, 0.7-0.9 for press-release wires, 0.8 unknown).
- After a trade closes: excess = trade return - SPY return over the exact same entry/exit times. A rising market therefore does not reward a bad source.
- step = 0.08 / sqrt(1 + priorTrades/4) * tanh(excess / 3). Small, bounded, shrinking as evidence grows.
- Trust is clamped to [0.3, 1.5]. Below 0.5 the source cannot open trades.
- Trust scales size: size = target x min(1, trust) x confidence factor. It can shrink a bet, never grow it past the cap.
- Every change is written to `trust_changes` with a plain-English why, shown on the Karthik view and in the daily email.

## Checks
- `tests/learn.test.ts`: beat-market raises, lag lowers, equal-to-market leaves unchanged, bounded, gentle.
