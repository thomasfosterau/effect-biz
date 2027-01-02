# `@thomasfosterau/effect-biz/inventory`

Inventory: warehouses and their locations, the stock ledger, reservations, lots and serial numbers, and what stock is worth. Guide: [`docs/inventory/`](../../../../docs/inventory/).

## Boundary

The module is inventory as abstract services, and holds no state: the entities, the services that a provider implements, the rules and the web APIs. `packages/orm/src/inventory/` is the provider that stores it, with the subscribers that join it to sales and purchasing. Nothing here may need it.

Imports only core's foundation, the party, catalogue and workflow modules, the imports module's `Importer` (in this module's importers alone), effect-jsonapi (an optional peer, from `./HttpApi` alone) and effect-auth (an optional peer of core, which this module needs). `./LedgerLink` and `./DailyJournals` alone import the ledger module too, and stay out of the barrel. Never manufacturing: it posts moves and reads events. Whoever else needs or brings stock says so through `Reservations.request` and `Arrivals.expect`.

## Invariants

- **An event carries ids, quantities, amounts and codes**, never a name, an address or what somebody wrote. A shipment's own address is a snapshot.
- **The ledger is only added to.** Moves and valuation entries are never changed or removed; a move is taken back by one the other way.
- **`make` validates and authorises**, and a provider does neither. `Adjustments` and `Stocktakes` also ask for approval as the caller, so their providers may answer `Forbidden`.
- **The levels are what the moves come to, the costs what the entries do, and each level's `reserved` what the reservations' `allocations` do.**
- **Quantities are kept in the product's base unit**, and costs in the company's base currency.
- **Every value is rounded as it is worked out, and the last of a layer takes what is left**, so entries add up to the cent. The costing in `internal/costing.ts` is pure, and a provider takes it from `./ProviderInternal`.
- **Nothing is valued without a method**, and a method in use changes only through `Valuations.revalue`.
- **`request` and `expect` say all of a document, each time**, so a subscriber may run late or twice. A subscriber reads the document as it is now, never the event's own amounts, unless each event counts once by its id.
- **What was counted or adjusted is so, even when it was set aside**: the reservations give way. No other command does, unless the settings allow negative stock.
- **Opening stock is worth what it says, by every method**, and is only of variants that never moved. Its other side is `inventory.opening` alone, so that one entry of the opening balances clears it.
- **A document posts once**: its status and its `postingId` are written with its moves, and `Stock.reverse` refuses its posting.
- **A work order has no document here**: it posts with `Stock.post`, whose lines settle its own reservations and what is expected of it (`reservationId`, `incomingId`), and nobody else's. `bringsFor` only says who is first in line for what comes in.
- **`Withdrawals` is for other modules, as their system principals**, and neither web API serves it. What it takes for an asset (`StockMove.CAPITALISED`) is posted to `inventory.capitalised`, not to cost of goods sold, so its source must name one.
- **A decision counts only for the request that is waited for** (`submission.requestId`).
- **A packing slip (`PackingSlipDocument`) is for whoever opens the boxes**: no price, cost or location is on it.
- **At most one document is numbered in a transaction.**
- **`./LedgerLink` posts one journal for each `inventory.valuation.posted`**, keyed by its aggregate, and only to accounts that the mapping gives. Stock's own account is asked for by the product's category alone, so that what leaves is credited where it was debited. A new kind of move or entry needs its other side there. Only what was earned or spent is posted with the move's dimensions: stock, and what is owed for it, never are.
- **What is posted is in one journal**, its own or that of its day. The subscriber decides which, by the day, and a day that has begun never changes how. What is collected commits with the event's inbox mark, and what was taken for a journal stays as it is until the journal is recorded (`CollectedPostings`).
- **A report's facts are made from the moves themselves**, in `StockReports`, never from an event's amounts, so that `rebuildMovements` writes what the subscriber did. A change to `factsOf` needs every host to rebuild: say so in its changeset.
- **A command added to a service is added to both `./HttpApi` and `./Rpc`**, which stay out of the barrel. `DailyJournals` is served by neither, as a host need not offer that choice, and `CollectedPostings` and `StockReportStore` never are: they authorise nobody. An entity has no field called `type`, which JSON:API reserves.

## Tests

`tests/inventory/Provider.test.ts` puts a stand-in provider beneath the services, and calls everything on both surfaces: a method added to a service is reached by both, and by nobody who may not. What inventory does is tested with the provider that stores it, in `packages/orm/tests/inventory/`.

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
