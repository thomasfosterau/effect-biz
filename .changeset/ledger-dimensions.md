---
"@thomasfosterau/effect-biz": minor
---

Journal lines carry dimensions, such as a cost centre or a project. `./DimensionSet` is a value for each of some dimensions; `Journal.LineInput` and `JournalLines.Part` take one, and every line of a journal has one, which is empty for those posted before. `Balances.byDimension` gives what was posted to each account by the values of a dimension, and is served over HTTP and RPC.

A provider of a ledger now writes `byDimension` too, and sets `dimensions` on the lines it gives, or refuses lines that have some as `Unsupported`.
