# What stock is worth

Stock is valued for each company and variant, in the company's base currency. What moves between a company's own locations changes nothing; what comes in or goes out writes an **entry**, in the same transaction.

## Methods

| Method     | What one that leaves is worth                                                       |
| ---------- | ----------------------------------------------------------------------------------- |
| `fifo`     | What the oldest still there cost.                                                   |
| `average`  | The average of what is there.                                                       |
| `standard` | The cost that `setStandard` set. What was paid beside it is the entry's `variance`. |

`InventorySettings.configure` chooses one, and others for some categories. Until then nothing that changes a value can be posted (`inventory.valuation-method-unset`).

Goods come in at the move's `unitCost`, turned into the base currency at the day's rate. Without one, they cost what the variant does now: its standard or average cost, or what the last cost. So does a customer's return.

Opening stock is worth what it says, by every method. Under `standard`, a variant with no cost set takes the line's as its standard, and a line that says another is refused (`inventory.other-standard-cost`).

With negative stock allowed, what leaves before it came in is valued at the last cost, and its entry `isProvisional`. When the goods come in, a `true-up` entry has the difference.

## Costs of getting it here

`land` shares freight or duty out among what some postings brought in, by quantity, value or weight. What is still there is worth more for it, and the share of what has gone is a variance.

## Changing the method

Once stock has been valued, only `revalue` changes how, and it says why:

- **Between `fifo` and `average`**, stock stays worth what it was. What is there becomes one layer, which under `fifo` is the first to leave.
- **To `standard`**, every variant that goes over needs a standard cost first (`inventory.standard-cost-unset`). Stock is worth that from then on, and a `revaluation` entry has the difference.
- **From `standard`**, stock stays worth what it was at its standard cost, as one layer.

Nothing before that moment changes. The settings keep each revaluation, with who, when, from and to.

The settings change first, then each variant by itself, which is valued the old way until it goes over. If that is interrupted, call it again: it goes on with the rest. It gives how many went over.

## Reports

`report` says what a company's stock was worth at any moment, by adding up the entries. `costs` has what each variant is worth now, with its layers, and `entries` the history. What moved, by day and warehouse, is in [another report](reports.md).

## Events

`inventory.valuation.posted` has each posting's entries, with the `accountCategory` of the product, for whoever keeps the books: [`LedgerLink`](ledger.md) posts them to effect-biz's ledger. `inventory.valuation.method-changed` says that a method did.
