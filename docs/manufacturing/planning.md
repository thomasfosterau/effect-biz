# Planning what to make and buy

`Planning` works out what a warehouse is to make and buy, and by when, so that all that is promised of its stock can leave on its day. It is part of [manufacturing](README.md), and reads [inventory](../inventory/README.md), the [bills of materials](README.md) and the suppliers' terms of the [catalogue](../catalogue/README.md).

```ts
import { Array, Effect } from "effect";
import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";

// Plans a warehouse, and says what is to be seen to first.
export const planToday = Effect.fnUntraced(function* (warehouseId: Location.WarehouseId) {
  const planning = yield* Planning.Planning;
  const run = yield* planning.run({ warehouseId });
  const { items } = yield* planning.lines(run.id, { sort: [{ field: "actBy" }] });

  return {
    isInTime: run.counts.late === 0,
    todo: Array.map(items, ({ kind, variantId, actBy }) => ({ kind, variantId, actBy })),
  };
});

console.log(Planning.NAME); // "manufacturing.plan"
```

A run changes nothing: no order, no reservation and no stock. What it says is kept as it was worked out, and the next run is another.

## What a line says

| `kind`      | What to do                                                          |
| ----------- | ------------------------------------------------------------------- |
| `make`      | Make some of the variant, by the bill `billOfMaterialsId`.          |
| `buy`       | Buy some of it.                                                     |
| `expedite`  | Have what is already ordered, `supply`, come by `neededOn`.         |
| `defer`     | Have it come later: it is not needed before `neededOn`.             |
| `cancel`    | Cancel it, as nothing needs it.                                     |
| `unplanned` | See to it by hand: `reason` is the code of why it can't be planned. |

- **`actBy`** is the last day to see to it: the day that work starts, or that it is ordered. Sort by it to have the most pressing first.
- **`dueOn`** is when it is there, and **`neededOn`** when it has to be.
- **`isLate`** says that it can't be there in time, even if it is seen to today. It is said of the line alone, not of what it goes into.

## What a plan goes by

- **What is needed** is every open reservation of the warehouse, by the day it was asked for. What has no day, or one that has passed, is needed today. That covers sales orders and the components of released work orders.
- **What there is** is all of the stock in the warehouse.
- **What is to come** is what is [expected](../inventory/stock.md) there, such as purchase orders and released work orders, and the work orders that are `planned`, whose components are needed too.
- **How much there has to be** whatever is promised is said by the [replenishment rule](../inventory/replenishment.md) of the variant and warehouse, in the season that each day is in.

Only products that are `stocked` are planned.

## How it is worked out

1. It goes through the variants from what nothing else is made from, down to what is bought. So all that needs a variant is known when its turn comes, whoever needs it.
2. For each it goes from day to day. What is there is used first, and then what is to come, the soonest first, whether or not it comes in time: that is what `expedite` and `defer` are for.
3. What is still short is made or bought, in the quantity that is short. The rule's `route` says which. Without a rule it is made when the product is manufacturable and has an active bill, and bought otherwise.
4. What is made is due on the day it is needed, and starts as late as its [routing](README.md#how-long-it-takes) allows. Each component is needed by the day that the operation which uses it starts. What can't start in time starts today, and is late.
5. What is bought is ordered as many days before as the supplier's `leadTimeDays` says: that of the first supplier in rank that gives one. Without one it is bought on the day that it is needed.

What is there on the day it is needed is in time.

## What can't be planned

One variant that can't be planned stops nothing else: it gets an `unplanned` line, and `reason` says why.

| `reason` | Why |
| --- | --- |
| `manufacturing.no-source` | It is not made here, and its product is archived or not purchasable. |
| `manufacturing.no-bill` | It is to be made, and no bill is in effect on the day that it would start. |
| `manufacturing.phantom` | It is to be made, and is never put into stock. |
| `manufacturing.too-long` | Its work goes on for more than ten years, or no day is worked. |

The whole run is refused for what these say:

| Code                           | Why                                                 |
| ------------------------------ | --------------------------------------------------- |
| `manufacturing.warehouse`      | The warehouse is archived, or is not the company's. |
| `manufacturing.cycle`          | The bills make something part of itself.            |
| `manufacturing.too-many-lines` | The plan has more than 5,000 lines.                 |

## What it does not do yet

- It makes no work orders or purchases of its lines, and runs when it is asked to, not on a schedule.
- It reads no forecasts, and makes and buys exactly what is short, not in lots.
- It plans one warehouse, and moves nothing from another.
- It puts each job where its own lead time does, however busy the work centres are: [`load`](README.md#what-the-work-centres-have-to-do) shows that.
- By-products count once the order that makes them is released.
