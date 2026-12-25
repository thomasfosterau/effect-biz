---
"@thomasfosterau/effect-biz": minor
---

Inventory posts what stock is worth to the general ledger. `./inventory/LedgerLink` has `postValuations`, a subscriber that records a balanced journal of each `inventory.valuation.posted` on the accounts of the company's mapping, and `reconcile`, which compares what stock is worth with the stock accounts, by document. Give its `needs` to `PostingNeeds.layer` and its `poster` to `WaitingPostings.layer`.
