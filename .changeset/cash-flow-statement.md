---
"@thomasfosterau/effect-biz": minor
---

Add the cash flow statement. `FinancialStatements.cashFlow` goes from a company's profit to the change in its cash, by operating, investing and financing, over any days and beside others. An account says where it counts with the new `cashFlow`: `cash`, `operating`, `investing` or `financing`; without one, equity is financing and the rest operating, and nothing is cash until it is marked. It is served as `POST /ledger-accounts/cash-flow` and `ledger.account.cash-flow`.

**For a ledger provider.** `Account` has a new field, `cashFlow`, which `Accounts` takes on `create` and `update`: keep it, or give `None` and refuse one as `Unsupported`. `FinancialStatements.Implementation` needs it of each account that `read` gives.
