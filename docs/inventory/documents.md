# Receipts, transfers and counts

Each of these is a numbered document that starts as a draft, and moves stock when it is posted. A document has at most 500 lines.

## Receipts

`Receipts.create` drafts a receipt, of the lines it is given or of all that an `origin`, such as a purchase order, is still to bring. `post` takes the goods in. A receipt of more than was ordered is taken all the same.

| Outcome    | Where a line's goods go                                                         |
| ---------- | ------------------------------------------------------------------------------- |
| `accepted` | To the line's location, or to where the warehouse keeps stock.                  |
| `held`     | To quality, until `inspect` sends the good ones to stock and the rest to scrap. |
| `rejected` | Nowhere: they go back. The receipt says why.                                    |

`putAway` moves accepted goods on to where they are kept. A line costs its `unitCost`, or what the document it came of says.

`Arrivals.expect` says what a document is to bring, and when. It counts as `incoming` until it arrives.

## Transfers

A transfer takes goods from one of a company's warehouses to another:

1. **`confirm`** sets aside what there is, and what is short waits as an order's does.
2. **`ship`** has all that is set aside leave. What was short can go later, with another `ship`.
3. **`receive`** takes in what arrived, all of it or some, and writes off what is `missing`.
4. **`close`** gives up what never went. A transfer that has all arrived is `received` by itself.

Goods in transit are the first warehouse's still, in its `transit` location, and are nobody's to pick. They are `incoming` to the second.

## Adjustments

An adjustment changes what there is by so much, with a reason. `submit` posts it, or asks for [approval](../workflow/approvals.md) when it is worth more than the settings' `approveAbove`. What it is worth is all that it changes, up or down. One that is rejected can be changed and submitted again. Its lines can have `dimensions`, which say whose loss or gain it is.

## Stocktakes

1. **`open`** lists what is thought to be there: a warehouse, or some of its locations, categories or variants.
2. **`count`** says how much there was. The last count of a line holds, and a count of something that nobody expected adds a line.
3. **`submit`** posts the differences, or asks for approval as an adjustment does. Lines that nobody counted are refused (`inventory.not-counted`) unless `leaveUncounted`.

Nothing stops while it is counted: what a line is off by is the count less what the ledger had at the moment it was counted. A stocktake that `isBlind` shows nobody what is expected.

**Cycle counts.** `openDue` opens a stocktake of what was not counted for so many days, by class: `{ a: 30, b: 90, c: 365 }`. Class A is what the most money goes through: the variants that make up the first 80% of what left in the last year, by value, then B up to 95% and C the rest. Run it on a schedule.

## Events

`inventory.receipt.*`, `inventory.transfer.*`, `inventory.adjustment.*` and `inventory.stocktake.*`. `inventory.receipt.posted` and `.inspected` say what was found of each line, in the product's base unit.
