---
"@thomasfosterau/effect-biz": minor
---

Sales orders say how much of them was paid. `receivables/SalesLink.reportPayments` records it on each order, as `unpaid`, `partially-paid` or `paid`, from its invoices, their credit notes and what is set against them. `invoicing/SalesLink.ordersOf` gives the orders that an invoice bills.
