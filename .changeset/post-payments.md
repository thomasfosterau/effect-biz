---
"@thomasfosterau/effect-biz": minor
---

Add `payables/LedgerLink`, which posts each payment of suppliers to the ledger with what the exchange rate made of it, and takes it back when its money comes back. Add `payables/PayableRecorder`, with which another module says what it owes, such as net pay or an expense claim, so that a payment batch can pay it. What a disputed bill owes is held until the dispute ends: a `Payable` says so as `disputed`, and `Payable.statusOf` needs it.
