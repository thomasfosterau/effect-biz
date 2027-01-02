---
"@thomasfosterau/effect-biz": minor
---

Say what a work order cost, and close it. `WorkOrders.cost` sets what was spent on materials, labour, machines and overhead against what was planned, and `WorkOrders.close` ends a completed order and expenses what it cost beyond what it made is worth. `manufacturing/LedgerLink` posts both to the general ledger beside inventory's link, so that a closed order leaves nothing in work in progress. Valuation entries can be found by the document they are for (`sourceIds`). A provider of `WorkOrders` implements `cost` and `close`, and the system principal `manufacturing.run-orders` also needs `stock-valuation:read`.
