# `@thomasfosterau/effect-biz/sales`

Sales: quotations, sales orders, what of them is fulfilled and invoiced, and returns. Guide: [`docs/sales/`](../../../../docs/sales/).

## Boundary

Imports only core, the party, catalogue and payment terms modules (the last for the code that a document names terms by), the SQL module (from `./Sql` alone), effect-jsonapi (an optional peer, from `./HttpApi` alone), effect-domain and effect-auth (an optional peer of core, which this module needs: the services authorise their own commands). Never inventory, purchasing, finance, the CRM or workflow: what sales needs of them is a port the host fills (`ApprovalGate`, `CreditExposure`, `TaxEstimates`), and what it learns of them comes through a subscriber the host makes (`SalesSubscriber.recordFulfilment`, `recordReceipts`). It raises no invoice and works out no tax.

## Invariants

- **An event carries ids, quantities, amounts and codes**, never a name, an address or what somebody wrote. A document's own names and addresses are snapshots, and stay when a party is merged or renamed.
- **An order's status is always `SalesOrder.statusOf` it.** Change what it follows from, through `settled` in `internal/orders.ts`, and never the status.
- **The status functions and `Invoicing`'s arithmetic are pure**, in `internal/`. A change to when something may be invoiced changes the table in `packages/core/tests/sales/invoicingSuite.ts` and the guide.
- **No line goes below what was done of it**: shipped, delivered or invoiced (`checkFloors`).
- **What was invoiced in all never passes a line's total**, and shares add up to it: they are taken off what is left, not rounded one by one.
- **Every request, credit and movement counts once.** Finance and the warehouse may say a thing twice.
- **What a subscriber records is what happened**: shipping while an order is on hold is recorded, not refused.
- **An agreed price is not priced again.** A line from a quotation is `isFixed`; an amendment prices only what it adds or changes.
- **Setting a price or a discount needs `override-price`** too, on every command that can (`internal/documents.ts`).
- **The `ApprovalGate` is asked outside the unit of work**, and the command goes on at the version that was asked about.
- **A kit's components are the order's `parts`**, exploded when the line is written and not again.
- **An order says that it is confirmed only once nothing holds it** (`isReleased`).
- **`QuotationRepository.matches` and `SalesOrderRepository.matches` define `find`.** `./Sql` must agree with each: a condition is added to both, and to the suites.
- **A document names no merged party** once `SalesSubscriber.repointMerged` has run, unless it is archived. A new party field joins it.
- **The tables change only by a new migration** in `./Sql`'s `module`, never by an edit to one that has been released. Their columns are in `internal/tables.ts`.
- **A command added to a service is added to both `./HttpApi` and `./Rpc`**, which stay out of the barrel.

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
