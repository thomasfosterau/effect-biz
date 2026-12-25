---
"@thomasfosterau/effect-biz": minor
"@thomasfosterau/effect-biz-orm": minor
---

Add exchange rates that a tenant keeps (#329). `exchange-rates/RateEntries` enters a day's rate by hand and imports those that the host's `RateSource` published. An entry never changes: a correction is another, and the last counts. `effect-biz-orm/exchange-rates/ExchangeRates` stores them, and answers core's `ExchangeRates` port, so pricing and the ledger convert at them. `ExchangeRate.answer` finds the rate for a request among some rates.
