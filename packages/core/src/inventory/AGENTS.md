# `@thomasfosterau/effect-biz/inventory`

Inventory: warehouses and their locations, the stock ledger, reservations, lots and serial numbers, and what stock is worth. Guide: [`docs/inventory/`](../../../../docs/inventory/).

## Boundary

Imports only core, the party, catalogue and workflow modules, the sales module (from `./SalesLink` alone) and the purchasing module (from `./PurchasingLink` alone), which both stay out of the barrel, the SQL module (from `./Sql` alone), effect-jsonapi (an optional peer, from `./HttpApi` alone), effect-domain and effect-auth (an optional peer of core, which this module needs: the services authorise their own commands). Never manufacturing or finance: they post moves and read events. Whoever else needs or brings stock says so through `Reservations.request` and `Arrivals.expect`.

## Invariants

- **An event carries ids, quantities, amounts and codes**, never a name, an address or what somebody wrote. A shipment's own address is a snapshot.
- **The ledger is only added to.** Moves and valuation entries are never changed or removed; a move is taken back by one the other way.
- **Whatever changes stock goes through `internal/books.ts`** (`open`, then `post`, `reserve` and the rest), which writes the moves, the levels, the lots, the reservations, the costs and the entries in one batch. Never write one of those repositories elsewhere.
- **The levels are what the moves come to, the costs what the entries do, and each level's `reserved` what the reservations' `allocations` do.** `ledgerSuite` checks it with whatever is done, in any order.
- **Quantities are kept in the product's base unit**, and costs in the company's base currency.
- **Every value is rounded as it is worked out, and the last of a layer takes what is left**, so entries add up to the cent. The costing in `internal/costing.ts` is pure.
- **Nothing is valued without a method**, and a method in use changes only through `Valuations.revalue`.
- **`request` and `expect` say all of a document, each time**, so a subscriber may run late or twice. A subscriber reads the document as it is now, never the event's own amounts, unless each event counts once by its id.
- **What was counted or adjusted is so, even when it was set aside**: the reservations give way. No other command does, unless the settings allow negative stock.
- **A document posts once**: its status and its `postingId` are written with its moves, and `Stock.reverse` refuses its posting.
- **A decision counts only for the request that is waited for** (`submission.requestId`).
- **At most one document is numbered in a transaction.**
- **Each repository's `matches` defines `find`.** `./Sql` must agree: a condition is added to both, and to the suites.
- **The tables change only by a new migration** in `./Sql`'s `module`, never by an edit to one that has been released. Their columns are in `internal/tables.ts`.
- **A command added to a service is added to both `./HttpApi` and `./Rpc`**, which stay out of the barrel. An entity has no field called `type`, which JSON:API reserves.

## Terms

- **Warehouse** — a place of a company's with locations in it. **Location** — somewhere in it that stock is put: an aisle, a shelf, a bin.
- **Place** — where a move goes from or to: a location, or **outside** (a supplier, a customer, production, or nowhere for an adjustment).
- **Move** — some of one variant going from one place to another. **Posting** — the moves that were posted at once.
- **Level** — how much of a variant, and lot, is in a location.
- **Lot** — stock of a variant that is told apart from the rest. A **serial number** is a lot of one.
- **Reservation** — what a line of a document needs. Its **allocations** are what is set aside for it, by location and lot, and the rest of it is a **backorder**.
- **Demand** — the kind of document that needs stock. **Supply** — the kind that brings it.
- **Incoming** — what a document is still to bring.
- **Layer** — what came in at one cost and is still there. **Owed** — what left before it came in, valued provisionally.
- **Entry** — what a move, a landed cost or a revaluation did to what stock is worth. **Variance** — what was paid beside that.
- **Landed cost** — what it cost to get goods here, such as freight.
- **Signal** — what a replenishment rule opens when there is too little, until there is enough.
- **Mark** — who did something to a document, and when.
