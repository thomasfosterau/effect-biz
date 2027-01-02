---
"@thomasfosterau/effect-biz": minor
---

`PurchaseOrder` has `payments` and `paymentStatus`, which say how much of what an order was billed was paid, and `purchasing.order.payment-recorded` tells when that changes. `PurchaseOrder.paymentStatusOf` works it out.
