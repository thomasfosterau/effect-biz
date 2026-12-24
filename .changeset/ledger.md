---
"@thomasfosterau/effect-biz": minor
---

Add the ledger module, `@thomasfosterau/effect-biz/ledger` (#339): the general ledger that the rest of finance posts to. It has a chart of accounts for each company, with groups and control accounts; journals that are drafted, posted and taken back, balanced in the company's base currency, with lines in other currencies at a rate; `Journals.record` and `retract`, with which another module posts once, in its own unit of work; and the trial balance and each account's activity, added up from what was posted. `./ledger/Sql` stores it on Postgres, SQLite and D1, and `./ledger/HttpApi` and `./ledger/Rpc` serve it.
