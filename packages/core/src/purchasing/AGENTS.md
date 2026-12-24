# `@thomasfosterau/effect-biz/purchasing`

Purchasing: requisitions, requests for quotation, purchase orders, what of them arrived and was billed, and replenishment. Guide: [`docs/purchasing/`](../../../../docs/purchasing/).

## Boundary

Imports only core, the party, catalogue and workflow modules, the sales module (from `./DropshipSubscriber` alone, which stays out of the barrel), the SQL module (from `./Sql` alone), effect-jsonapi (an optional peer, from `./HttpApi` alone), effect-domain and effect-auth (an optional peer of core, which this module needs: the services authorise their own commands). Never inventory, manufacturing or finance: what purchasing learns of them comes through a subscriber the host makes (`PurchasingSubscriber.recordReceipts`, `recordBills`, `recordNeeds`) or the `ReplenishmentNeeds` port. It keeps no stock, raises no bill and pays none.

## Invariants

- **An event carries ids, quantities, amounts and codes**, never a name, an address or what somebody wrote. A document's own names and addresses are snapshots, and stay when a party is merged or renamed.
- **A status is always the entity's `statusOf`.** Change what it follows from, through `settled` in `internal/orders.ts` for an order, and never the status.
- **What a line has received, held, rejected and billed is always worked out of the order's `receipts` and `bills`** (`tallied`), in the line's unit. Never set it.
- **Every receipt and bill counts once**, by its kind and reference.
- **What a subscriber records is what happened**: more than was ordered or accepted is recorded and flagged. Only a command refuses it.
- **No line goes below what arrived of it**, by an amendment or a cancellation.
- **Nothing is sent for more than was approved.** An amendment that comes to more waits as the order's `proposal`, and the order stays as it was.
- **A decision counts only for the request that is waited for** (`submission.requestId`, or the proposal's).
- **A requisition's line is in one open request or on one order at a time.** The unit of work that puts it there marks it, and the one that takes it off frees it.
- **At most one document is numbered in a transaction.** `createFromRequisition`, `award` and `accept` commit one order at a time, and go on with the rest when they are called again.
- **A suggestion is one per run, variant and warehouse**, and at most one of them is open for a variant and warehouse.
- **Each repository's `matches` defines `find`.** `./Sql` must agree: a condition is added to both, and to the suites.
- **A document names no merged party** once `PurchasingSubscriber.repointMerged` has run, unless it is archived. A new party field joins it.
- **The tables change only by a new migration** in `./Sql`'s `module`, never by an edit to one that has been released. Their columns are in `internal/tables.ts`.
- **A command added to a service is added to both `./HttpApi` and `./Rpc`**, which stay out of the barrel.

## Terms

- **Requisition** — what somebody asks the company to buy.
- **Request for quotation (RFQ)** — what several suppliers are asked to price. A **quote** is one supplier's answer for one line, and an **award** makes it the winner.
- **Order** — what the company agreed to buy of one supplier.
- **Kind** — how a line arrives: goods, dropship or direct.
- **Terms** — the catalogue's `SupplierProduct`: a supplier's unit, minimum, multiple, prices and lead time.
- **Landed price** — what one costs with its share of the freight.
- **Destination** — where goods go: a warehouse, a project or a customer.
- **Submission** — an approval that is waited for. A **proposal** is an amendment that waits for one.
- **Receipt** — what arrived, was shipped or was inspected at once. Its **outcome** is accepted, held or rejected.
- **Match data** — what was ordered, received and billed, side by side.
- **Need** — what a warehouse is short of. A **run** is one look at all of them, and a **suggestion** what to order for one.
