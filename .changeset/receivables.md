---
"@thomasfosterau/effect-biz": minor
---

Add receivables: what customers owe a company. `receivables/Receivables` has one for each instalment of an issued invoice, and a credit for each credit note, and says what each customer owes as at a day and how late it is. `receivables/Allocations` sets a customer's credit against what they owe, and undoes it. `receivables/HttpApi` and `receivables/Rpc` serve both, and `effect-biz-orm/receivables/Receivables` stores them. The bands of an ageing are in a module of their own, `AgeingBands`, which payables use too.
