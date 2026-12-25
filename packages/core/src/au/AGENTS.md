# `@thomasfosterau/effect-biz/au`

Australia: what is particular to it, behind the ports of the other modules. Guide: [`docs/au/`](../../../../docs/au/).

## Boundary

Imports core's foundation and the modules whose ports it fills (`exchange-rates`). No other module may import it: a rule that holds in one country has no place in them. It holds no state and defines no entity.

## Invariants

- **A port's own rules hold**: a `RateSource` gives rates of the day asked for, and none for a day without any.
- **What a public body publishes is decoded with `Schema`**, and what doesn't decode is `Unavailable`, never a guess.
- **No test reaches the body's site.** `packages/core/tests/au/` has an excerpt of what it publishes.

## Terms

- **RBA** — the Reserve Bank of Australia.
- **Table F11.1** — its daily exchange rates, as CSV: a row for each day, a column for each currency, and what one Australian dollar is worth in it.
