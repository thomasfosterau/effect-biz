---
"@thomasfosterau/effect-biz": minor
---

Close the ledger's periods and years (#340): `./ledger/Periods` closes, locks and reopens the months of a company's fiscal years. Only whoever may `ledger-period:post-closed` posts to a closed period, and nobody to a locked one. What a module records late goes to the first open day, or is refused, as the company chose. Closing a year takes its income and expense to retained earnings with a journal, and reopening it takes that journal back. It is served over JSON:API and RPC with the rest of the ledger.

A host provides `./ledger/WaitingPostings`, which names what its modules are still to post: a period does not close until that is done. `layerNone` is for a host whose modules post nothing. A ledger provider makes `Periods` too, with `Periods.unsupported` if it cannot close, and `Testing.contract` needs a `clerk`, who may do everything but post to a closed period. `./ledger/Closing` has the rules for a provider that keeps a ledger itself, and `CalendarDate.addMonths` is new.
