# `@thomasfosterau/effect-biz/purchasing`

Purchasing: requisitions, requests for quotation, purchase orders, what of them arrived and was billed, and replenishment. Guide: [`docs/purchasing/`](../../../../docs/purchasing/).

## Boundary

The module is purchasing as abstract services, and holds no state: the entities, the services that a provider implements, the rules and the web APIs. `packages/orm/src/purchasing/` is the provider that stores it, with the subscribers that join it to approvals, parties and sales. Nothing here may need it.

Imports only core's foundation, the party, catalogue, workflow and payment terms modules (the last for the code that an order names terms by), effect-jsonapi (an optional peer, from `./HttpApi` and `./Client` alone) and effect-auth (an optional peer of core, which this module needs). Never sales, inventory, manufacturing or finance: what purchasing learns of them comes through the provider's subscribers or the `ReplenishmentNeeds` port, and what goes back to a supplier leaves the stock through the `ReturnedGoods` port. It keeps no stock, raises no bill and pays none.

## Invariants

- **An event carries ids, quantities, amounts and codes**, never a name, an address or what somebody wrote. A document's own names and addresses are snapshots, and stay when a party is merged or renamed.
- **`make` validates and authorises**, and a provider does neither. All but `Receiving` also ask for approval, or for a party or supplier's terms, as the caller, so their providers may answer `Forbidden`.
- **A status is always the entity's `statusOf`**, but for a return's, which its commands set. Change what it follows from, through `settled` in `internal/orders.ts` for an order, and never the status.
- **What a line has received, held, rejected and billed is always worked out of the order's `receipts` and `bills`** (`tallied`), in the line's unit. Never set it.
- **What went back counts once, by its return** (`returned`), and only once the return is sent. `received` still has it, and so does the order's status: what may be billed is what was accepted and kept (`keptOf`).
- **A return is sent with its goods**: the order, the return and the stock change in one unit of work, or none does.
- **A return is `credited` by quantity**: once its `credits`, each counted once by its reference, have as much of every line as went back. What they come to is for whoever matches them.
- **How much was paid is always `paymentStatusOf`** the order's `bills` and `payments`. What finance says of a bill replaces what it said before, and may come before the bill does.
- **Every receipt and bill counts once**, by its kind and reference.
- **What a subscriber records is what happened**: more than was ordered or accepted is recorded and flagged. Only a command refuses it.
- **No line goes below what arrived of it**, by an amendment or a cancellation.
- **Nothing is sent for more than was approved.** An amendment that comes to more waits as the order's `proposal`, and the order stays as it was.
- **A decision counts only for the request that is waited for** (`submission.requestId`, or the proposal's).
- **A requisition's line is in one open request or on one order at a time.**
- **A printed order (`PurchaseOrderDocument`) is for the supplier**: nothing of approvals, charges, requisitions, sales, receipts or bills is on it.
- **A command added to a service is added to both `./HttpApi` and `./Rpc`**, which stay out of the barrel. The groups are in `internal/httpGroups.ts` and `internal/rpcGroups.ts`, apart from their handlers.
- **`./Client` is for browsers**: nothing that it imports may need a service, storage or effect-auth. `vp run check` bundles it and fails on server code.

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
- **Return** — accepted goods that go back to the supplier, for a **credit** or a **replacement**. What an inspection rejects is not one, as it was never accepted.
- **Match data** — what was ordered, received and billed, side by side.
- **Need** — what a warehouse is short of. A **run** is one look at all of them, and a **suggestion** what to order for one.
