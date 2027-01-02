---
"@thomasfosterau/effect-biz": minor
---

Add payees' bank accounts. `payables/PayeeAccounts` keeps the accounts that a company pays into: a second person verifies each before it can be paid into, one never changes, and its numbers are shown only by `reveal`, which has its own permission and is recorded. `payables/PayablesSettings` lets a business of one person verify its own. `payables/HttpApi` and `payables/Rpc` serve them, and `effect-biz-orm/payables/Payables` stores them; its layer now also needs `Parties`, `IdentifierSchemes` and `IdGenerator`.
