---
"@thomasfosterau/effect-biz": minor
---

Add payment batches. `payables/PaymentBatches` pays several payees in one go: it takes payables and credits, is approved by the company's policy, is exported as a file for a bank, and is confirmed with what the bank rejected. A payable is in one batch at a time, and what is rejected or comes back is payable again. `payables/BankFiles` is the port that writes the file: core has no bank's layout. A `Payable` has the statuses `paying` and `settled`, its `settlements`, and the events `payables.payable.settled` and `payables.payable.reopened`. `payables/HttpApi` and `payables/Rpc` serve the batches, and `effect-biz-orm/payables/Payables` stores them; its layer now also needs `BankFiles`, `NumberSequences` and `Approvals`.
