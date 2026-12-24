---
"@thomasfosterau/effect-biz": minor
---

Add exchange rates. `@thomasfosterau/effect-biz/ExchangeRate` has the `ExchangeRates` port, which gives the `ExchangeRate` for a pair of currencies on a day (its rate, the day it is of and its source), or fails with `core.no-exchange-rate`. `layer(rates)` answers from a list, by the latest rate of the day or before it in either direction; `convert` applies a rate to `Money` with a rounding policy.
