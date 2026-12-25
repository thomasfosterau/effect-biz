---
"@thomasfosterau/effect-biz": minor
---

Add the ledger module, `@thomasfosterau/effect-biz/ledger` (#339): the general ledger that the rest of finance posts to, as abstract services that a provider supplies (#362). It has a chart of accounts for each company, with groups and control accounts; journals that are drafted, posted and taken back, balanced in the company's base currency, with lines in other currencies at a rate; `JournalRecorder`, with which another module posts once for a key; and the trial balance and each account's activity. `./ledger/HttpApi` and `./ledger/Rpc` serve it, and `./ledger/Testing` has the contract that every provider passes.

For providers, add `./Provider`, `./Revision` (an opaque state of an entity, in place of a version), `Id.opaque`, and `BizError.Unsupported`, which an API answers with 501. `BizError.ConcurrencyConflict`'s `expected` and `actual` may be text as well as numbers.
