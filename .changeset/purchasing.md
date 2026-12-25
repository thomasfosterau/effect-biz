---
"@thomasfosterau/effect-biz": minor
---

Add the purchasing module, `./purchasing`. `PurchaseRequisitions` takes what staff ask for through approval. `RequestsForQuotation` asks several suppliers, ranks their quotes and orders from whoever wins each line. `PurchaseOrders` buys on a supplier's terms or at a price of its own, and approves, sends, amends and cancels orders. `Receiving` records what arrived, was inspected, rejected and billed, and gives what a three-way match needs. `Replenishment` suggests what to order for what stock or a plan needs, and `ReplenishmentWorkflow` does that once for each planning run. They are abstract services, which a provider supplies: `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. Its `./purchasing/PurchasingSubscriber` follows approvals, the warehouse, the accounts and parties, its `./purchasing/DropshipSubscriber` ties what a supplier ships to the sales order, and its `./purchasing/ReplenishmentRunner` runs planning. `./purchasing/HttpApi` and `./purchasing/Rpc` serve it.

Approvals are the workflow module's: give each company that buys a policy for `PurchaseRequisition` and one for `PurchaseOrder`.
