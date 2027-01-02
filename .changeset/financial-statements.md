---
"@thomasfosterau/effect-biz": minor
---

Add the profit and loss and the balance sheet (#347). `./ledger/FinancialStatements` makes both up from the ledger's own totals, grouped by the chart of accounts, for any days and beside up to 12 others. A profit and loss leaves out the journals that close a year, and a balance sheet shows the profit that is not in retained earnings yet, of the current fiscal year and of earlier ones. They are served over JSON:API and RPC with the rest of the ledger, to whoever has `ledger:read`.

A ledger provider makes `FinancialStatements` too: `make` takes what the ledger has at the end of some days, in one reading, and `Testing.contract` checks it.
