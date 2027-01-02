---
"@thomasfosterau/effect-biz": minor
---

Post supplier bills to the general ledger. `bills/LedgerLink` records a journal of what the supplier is owed, what was charged and the tax on it once a bill or credit note is approved, and takes it back when it is voided. Goods kept in stock are taken off what was received and not billed, and `bills/ClearingEvent` says what they were billed for beyond what they came at, which is posted as a price variance. `purchasing/MatchData` says what `kind` each line is.
