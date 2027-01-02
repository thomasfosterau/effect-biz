---
"@thomasfosterau/effect-biz": minor
---

Record the work of a work order. `WorkOrders` takes its components out of stock (`consume`), records how long its operations took (`report`), puts what it made into stock with its by-products (`produce`), and completes it (`complete`). A provider of `WorkOrders` implements all four. `Stock.post` takes lines that differ in `kind`, that name a `sourceLineId`, and that settle what was reserved for a work order (`reservationId`) or expected of it (`incomingId`). The system principal `manufacturing.run-orders` also needs `stock:post`, `stock-reservation:read` and `incoming-stock:read`.
