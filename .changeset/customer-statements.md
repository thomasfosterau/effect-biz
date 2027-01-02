---
"@thomasfosterau/effect-biz": minor
---

Give a customer's statement (`Receivables.statement`): what they owed at the start of a period, each document and payment in it, and what they owed at the end. `receivables/OnlinePayments` records what was paid and refunded through `Payments`, once each. Sales' credit checks can go by what customers owe, with `effect-biz-orm/receivables/SalesLink.layerCreditExposure`.
