# Warehouses and stock

## Warehouses and locations

`Warehouses.create` makes a warehouse with a location for each of its `defaults`: `stock`, `receiving`, `shipping`, `quality`, `scrap` and `transit`. Point any but `transit` at another of its locations with `update`.

`Locations.create` adds more, one within another, as deep as you like: an aisle, its shelves, their bins. `isPickable` says whether orders are filled from it, and `isStorable` whether anything is put there at all. A code is one warehouse's or one location's alone, in any case.

A warehouse or location is archived once it is empty. Nothing goes to an archived one.

## The ledger

Every change of stock is a **move**, of one variant, from one place to another. A place is a location, or `Outside`: with a supplier, a customer, production, or nowhere for an adjustment. Moves are only ever added, so what there was at any moment (`Stock.asOf`) can be worked out of them.

`Stock.post` posts up to 500 moves at once, all of them or none, as one **posting**. The documents of this module post for you. Post yourself for what they don't cover, such as goods used in production.

- **Quantities** may be in any of the product's units, and are kept in its base unit. The move keeps what was `entered`.
- **Starting out.** `Stock.open` posts what a company had when it began to keep its stock here, at the start of a day, and each line says what it is worth. A line with `receivedOn` keeps its place among the cost layers. A variant that has moved already is refused (`inventory.stock-moved`): adjust it instead.
- **For a work order.** A posting whose `source` is a work order may say on a line which of its reservations it takes (`reservationId`), or which of what it was to bring has come (`incomingId`). What came then costs what was expected, unless the line says.
- **Dimensions.** A line can have `dimensions`, such as its cost centre or its project. They say nothing of where stock is: [the ledger](ledger.md) tells what it cost apart by them, once it is sold, lost or scrapped. Nothing here checks them.
- **Taking back.** `Stock.reverse` posts the same moves the other way, once. What a document posted is put right with another document instead (`inventory.posted-by-document`).
- **More than there is** is refused (`inventory.insufficient-stock`), and so is what is set aside for somebody (`inventory.stock-reserved`), unless the company's settings say `negativeStock: "allow"`. Then the event lists what went below nothing.

## What there is

`Stock.levels` has a row for each variant, location and lot. `Stock.availability` adds them up by warehouse:

| Member      | What it is                                                                 |
| ----------- | -------------------------------------------------------------------------- |
| `onHand`    | How much is there, wherever in the warehouse                               |
| `reserved`  | How much of that is set aside                                              |
| `available` | What may be promised: in locations that are picked from, and not set aside |
| `incoming`  | What is on its way, by a day if you ask for one                            |
| `outgoing`  | What is promised and has not left, whether or not it is set aside          |
| `projected` | `onHand` + `incoming` − `outgoing`                                         |

## Lots and serial numbers

A product's `tracking` in the catalogue says whether its stock is told apart by lot or by serial number, and whether it expires. Moves of it then name one, by `lotId`, or by `lot` for one that may be new. A serial number is a lot of one, and is in one place at a time (`inventory.serial-elsewhere`).

An expired lot is not promised, and doesn't go to customers (`inventory.lot-expired`), unless the settings say `expiredStock: "allow"`. `Lots.find` takes `expiresBy`.

`Lots.trace` follows a lot back to the receipts it came with, or on to the shipments it left with. It goes through production: moves that name the same work order as their `source` say what was made of what.

## Events

`inventory.move.posted` has every posting's moves, and what went below nothing. The rest are `inventory.warehouse.*`, `inventory.location.*`, `inventory.lot.*` and `inventory.settings.configured`.
