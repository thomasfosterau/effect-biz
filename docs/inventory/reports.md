# Reports of what moved (`./inventory/StockReports`)

`StockReports.movements` adds up what came into and went out of each warehouse, by day, month, product, warehouse and kind of move. It is a [report](../core/reports.md): kept up by a subscriber, so asking it doesn't read the ledger of moves.

```ts
import { BigDecimal, Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as StockReports from "@thomasfosterau/effect-biz/inventory/StockReports";

// What was on hand at the end of a day, by product and warehouse.
export const onHandAt = Effect.fn("onHandAt")(function* (day: CalendarDate.CalendarDate) {
  const companyId = yield* Tenancy.currentCompany;
  const reports = yield* StockReports.StockReports;
  const { items } = yield* reports.movements({
    companyId,
    dimensions: ["variantId", "warehouseId"],
    measures: ["change"],
    range: { day: { lte: day } },
  });

  return items.map(
    ({ variantId, warehouseId, change }) =>
      `${variantId} in ${warehouseId}: ${BigDecimal.format(change)}`,
  );
});

console.log(StockReports.Movements.name); // inventory.stock-movements
```

## What it has

| Dimension | Is |
| --- | --- |
| `day`, `month` | When it moved, where the company is: `2027-01-31`, `2027-01` |
| `warehouseId`, `variantId` | Where, and what |
| `kind` | Why: `receipt`, `issue`, `transfer` and the rest of `StockMove.Kind` |

| Measure     | Is                                                                  |
| ----------- | ------------------------------------------------------------------- |
| `in`, `out` | How much came in, and how much went out, in the product's base unit |
| `change`    | `in` less `out`                                                     |
| `moves`     | How many times something came in or went out                        |

Two products' quantities can't be added up, so `in`, `out` and `change` need `variantId` among the dimensions, or one value of it in `in`. `moves` needs neither.

What goes from one warehouse to another goes out of the one and comes into the other. What moves within a warehouse isn't there.

It follows a moment behind the stock itself. Use `Stock.levels` for what is there now, and `Valuations.report` for what it is worth.

## Setting it up

1. **Keep it somewhere.** `@thomasfosterau/effect-biz-orm/inventory/StockReports` has its tables and its store ([guide](../orm/inventory.md#the-reports)). Provide `StockReports.layer` over it.
2. **Keep it up.** Give `StockReports.projectMovements` to the host's `Dispatcher`.
3. **Let it read.** The subscriber is the system principal `StockReports.NAME`, which needs `stock:read`. Whoever asks for the report needs `stock-report:read`.
4. **Fill it in.** For each company that already has stock, run `StockReports.rebuildMovements(companyId)` once. Stock may move while it runs. If it stops halfway, run it again.

Run `rebuildMovements` again after a company's time zone changes: what moved before is otherwise under the old zone's days.
