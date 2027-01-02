---
"@thomasfosterau/effect-biz": minor
---

Sales has a report: `./sales/SalesReports` adds up what customers ordered, by day, month, customer, sales representative, product and currency, and is served over JSON:API and RPC by `ReportGroup` and `ReportRpcs`. A host with orders runs `SalesReports.rebuildBookings` once for each company. An order that a merge of parties moves to another customer records `sales.order.repointed`. For reports of your own, `./Report` has `Month`, `monthOf` and `optional`, for a dimension that not every fact has.
