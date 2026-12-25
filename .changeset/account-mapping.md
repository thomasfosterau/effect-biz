---
"@thomasfosterau/effect-biz": minor
---

`ledger/AccountMappings` keeps which accounts a company's modules post to: rules by purpose, with conditions such as a product's category, of which the closest wins and says why. A posting with no rule for it is refused with `ledger.account-mapping-missing`, and `readiness` finds what is missing before a module goes live. The host lists what its modules post for with `ledger/PostingNeeds`. `ledgerHandlers` and the ledger's RPC layer now need `AccountMappings`.
