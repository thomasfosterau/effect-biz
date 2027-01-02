---
"@thomasfosterau/effect-biz": minor
---

`sales/Client` has typed clients of sales for browsers: `makeHttp` over JSON:API and `makeRpc` over RPC, with the groups they are made from. A bundle of one holds none of the services. What a client needs of the service modules moved to modules of its own, and is still exported where it was: `CreditInput`, `BookLine` and `BookEntry` are in `sales/SalesOrder`, and the `Bookings` report is in the new `sales/Bookings`.
