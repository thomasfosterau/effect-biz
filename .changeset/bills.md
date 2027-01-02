---
"@thomasfosterau/effect-biz": minor
---

Add supplier bills and supplier credits. `bills/Bills` enters what a supplier sent, for lines of purchase orders or anything else, with its tax, when it is to be paid and what it comes to in the company's base currency. It refuses a bill that the company has already, and has each approved by the company's policy for `Bill`. `bills/HttpApi` and `bills/Rpc` serve it, and `effect-biz-orm/bills/Bills` stores it.
