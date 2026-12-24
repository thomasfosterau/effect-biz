---
"@thomasfosterau/effect-biz": minor
---

Add the sales module, `./sales`. `Quotations` writes, prices, sends, revises and expires quotations. `SalesOrders` takes orders from scratch or from an accepted quotation, holds them for credit or a low price, changes and cancels them, and follows what is reserved, shipped and delivered. `Invoicing` decides what may be invoiced, on shipment, on delivery, on order, by milestones or by hand, and asks finance for it with an event. `SalesReturns` takes goods back, and credits or replaces them. The host answers through ports: `ApprovalGate`, `CreditExposure` and `TaxEstimates`. `SalesSubscriber` follows the warehouse, parties and products. `./sales/Sql` stores it all in Postgres, SQLite or Cloudflare D1, and `./sales/HttpApi` and `./sales/Rpc` serve it.

A `CustomerProfile` gains `shouldShipComplete` and `invoicing`, how a customer's orders ship and are invoiced unless they say otherwise. Both can be left out of `setCustomerProfile`; code that constructs a `CustomerProfile` itself must give them. `./party/Sql` has a migration for them.

CRM opportunities work with it. An opportunity has the products it is about (`productIds`), which a stage may require, and `OpportunitySubscriber.winAccepted` wins one when the customer accepts a quotation that names it. Code that constructs an `Opportunity` itself must give `productIds`. `./crm/Sql` has a migration for them.
