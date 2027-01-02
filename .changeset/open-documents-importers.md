---
"@thomasfosterau/effect-biz": minor
---

What a company has open can be brought in from files. `./inventory/WarehouseImporter` brings in warehouses and their locations, `./inventory/OpeningStockImporter` what is in stock by location and lot with what it is worth, and `./sales/SalesOrderImporter` and `./purchasing/PurchaseOrderImporter` the open orders with what was shipped, received, invoiced and billed of them, so that only the rest is still to do. They call new commands, which raise nothing for what happened before: `Stock.open`, `SalesOrders.carryOver` and `PurchaseOrders.carryOver`, each with an action of its own. Orders keep the number that they had as `formerNumber`.

In the ledger, opening stock is posted against a new optional purpose, `inventory.opening`. An importer of your own reads records of several rows with `Importer.makeDocument`.
