---
"@thomasfosterau/effect-biz": minor
---

Modules can offer reports. `./Report` declares one by its dimensions and measures, checks and types what is asked of it, and has the subscriber and the rebuild that write its facts. The first is `./inventory/StockReports`: what moved into and out of each warehouse, by day, month, product and kind, served over JSON:API and RPC by `ReportGroup` and `ReportRpcs`. A host with stock runs `StockReports.rebuildMovements` once for each company.
