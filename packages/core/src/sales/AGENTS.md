# `@thomasfosterau/effect-biz/sales`

Sales: quotations, sales orders, what of them is fulfilled and invoiced, and returns. Guide: [`docs/sales/`](../../../../docs/sales/).

## Boundary

Imports only core, the party, catalogue and payment terms modules (the last for the code that a document names terms by), effect-jsonapi (an optional peer, from `./HttpApi` and `./Client` alone), effect-domain and effect-auth (an optional peer of core, which this module needs: the services authorise their own commands). It keeps nothing: a provider does, over each service's `make` (`packages/orm/src/sales` is one), and shares the rules in `./ProviderInternal`. Never inventory, purchasing, finance, the CRM or workflow: what sales needs of them is a port the host fills (`ApprovalGate`, `CreditExposure`, `TaxEstimates`), and what it learns of them comes through a provider's subscribers. It raises no invoice and works out no tax.

## Invariants

- **An event carries ids, quantities, amounts and codes**, never a name, an address or what somebody wrote. A document's own names and addresses are snapshots, and stay when a party is merged or renamed.
- **An order's status is always `SalesOrder.statusOf` it.** Change what it follows from, through `settled` in `internal/orders.ts`, and never the status.
- **The status functions and `Invoicing`'s arithmetic are pure**, in `internal/`. A change to when something may be invoiced changes the table in `packages/orm/tests/sales/invoicingSuite.ts` and the guide.
- **No line goes below what was done of it**: shipped, delivered or invoiced (`checkFloors`).
- **What was invoiced in all never passes a line's total**, and shares add up to it: they are taken off what is left, not rounded one by one.
- **Every request, credit and movement counts once.** Finance and the warehouse may say a thing twice.
- **What a subscriber records is what happened**: shipping while an order is on hold is recorded, not refused.
- **An agreed price is not priced again.** A line from a quotation is `isFixed`; an amendment prices only what it adds or changes.
- **Setting a price or a discount needs `override-price`** too, on every command that can (`internal/documents.ts`).
- **A kit's components are the order's `parts`**, exploded when the line is written and not again.
- **An order says that it is confirmed only once nothing holds it** (`isReleased`).
- **A report's facts are made from the order itself**, in `SalesReports`, never from an event's amounts, so that `rebuildBookings` writes what the subscriber did. An event that changes what an order comes to, or whose it is, joins the ones it listens to. A change to `factsOf` needs every host to rebuild: say so in its changeset.
- **A printed quotation or order says nothing of the company's own business** (`QuotationDocument`, `SalesOrderDocument`): no step, approval, hold, sales rep, opportunity, or what was fulfilled, invoiced and paid.
- **A command added to a service is added to both `./HttpApi` and `./Rpc`**, which stay out of the barrel. `SalesReportStore` is served by neither: it authorises nobody. The groups are in `internal/httpGroups.ts` and `internal/rpcGroups.ts`, apart from their handlers.
- **`./Client` is for browsers**: nothing that it imports may need a service, storage or effect-auth, so a schema that a group names is never in a service's file (`SalesOrder` has `CreditInput` and `BookEntry`, and `./Bookings` the report). `vp run check` bundles it and fails on server code.

## Terms

- **Quotation** — what a customer is offered, and until when. A **revision** is one it was sent before.
- **Order** — what a customer agreed to buy.
- **Line** — one thing sold, at a price. A **part** is what of it is picked and shipped: a kit has several.
- **Kind** — how a line is fulfilled: goods, kit, dropship or service.
- **Hold** — why an order may not go on: manual, credit or pricing.
- **Amendment** — a change to a confirmed order, and what it changed.
- **Movement** — some of a line reserved, picked, shipped or delivered.
- **Invoicing policy** — when an order may be invoiced. A **milestone** is one point at which a share may be.
- **Charge** — a quantity and an amount of a line, to invoice or credit.
- **Return** — goods of one order coming back. Its **disposition** is what comes of them.
- **Order book** — the orders still to fulfil.
