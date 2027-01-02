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

A run changes nothing: no order, no reservation and no stock. What it says is kept as it was worked out, and the next run is another. [Apply it](#applying-a-plan) to have its work orders planned.

## Forecasts

A forecast is how much of a variant a warehouse is thought to sell from one day until another, in any unit of the product's. `Forecasts` keeps them, and the next run reads them.

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as Forecasts from "@thomasfosterau/effect-biz/manufacturing/Forecasts";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";

// Thinks that 200 are sold in July.
export const expectJuly = Effect.fnUntraced(function* (
  warehouseId: Location.WarehouseId,
  variantId: Product.VariantId,
) {
  const forecasts = yield* Forecasts.Forecasts;
  return yield* forecasts.create({
    warehouseId,
    variantId,
    from: CalendarDate.CalendarDate.make("2026-07-01"),
    until: CalendarDate.CalendarDate.make("2026-07-31"),
    quantity: new Quantity.Quantity({
      amount: Decimal.make("200"),
      unit: Quantity.UnitCode.make("EA"),
    }),
  });
});

console.log(Forecasts.actions.action("create")); // "forecast:create"
```

- **What customers order is taken off it**, so that nothing is planned twice: every sales order that is wanted on a day of the period, whether or not it has left. One that names no day counts on the day that it was made. What is ordered beyond the forecast is needed as well.
- **What is left of it** is needed on the first day of the period, or today once that has begun. Forecast by the week if a month's worth is too much to have at once.
- **Once the period is over** it adds nothing.
- **Forecasts that overlap add up**, and an order is taken off one of them alone: the one that ends first.

A forecast is refused when it ends before it begins (`manufacturing.days`), for what is not kept in stock (`manufacturing.not-stocked`), and for a warehouse that is archived or another company's (`manufacturing.warehouse`).

## Lot sizes

`LotSizes` says how much of a variant a warehouse makes or buys at once, in the product's own unit. Without one it is exactly what is short: lot for lot.

| `policy` | What is made or bought |
| --- | --- |
| `{ _tag: "Fixed", quantity }` | As many lots of `quantity` as it takes, each a line of its own, such as what fills an oven. |
| `{ _tag: "MinMultiple", minimum, multiple }` | One lot of at least `minimum`, rounded up to a multiple of `multiple`, if one is given, such as of a carton. |

What is made or bought beyond what is short is there for whatever needs it next. A warehouse has one lot size for each variant: another is refused with `AlreadyExists`, also when the first is archived. Restore that one instead.

It is about what planning makes and buys. How much there has to be in stock, and how much is topped up when there is less, is for the [replenishment rule](../inventory/replenishment.md).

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
- **What is thought to be sold** is what the warehouse's [forecasts](#forecasts) say, less what customers have ordered of it.
- **What there is** is all of the stock in the warehouse.
- **What is to come** is what is [expected](../inventory/stock.md) there, such as purchase orders and released work orders, and the work orders that are `planned`, whose components are needed too. Those that planning itself made, and that nobody has changed, are left out: they are planned anew.
- **How much there has to be** whatever is promised is said by the [replenishment rule](../inventory/replenishment.md) of the variant and warehouse, in the season that each day is in.

Only products that are `stocked` are planned. What was [configured](../configurator/README.md#from-an-order-to-the-work) for a customer has its work orders from the sales order, so a plan proposes none, unless something else is made from it, it is forecast, or a replenishment rule keeps some of it. What those work orders take is planned as ever.

## How it is worked out

1. It goes through the variants from what nothing else is made from, down to what is bought. So all that needs a variant is known when its turn comes, whoever needs it.
2. For each it goes from day to day. What is there is used first, and then what is to come, the soonest first, whether or not it comes in time: that is what `expedite` and `defer` are for.
3. What is still short is made or bought, in the quantity that is short, or in [lots](#lot-sizes) of the size that is set. The rule's `route` says which. Without a rule it is made when the product is manufacturable and has an active bill, and bought otherwise.
4. What is made is due on the day it is needed, and starts as late as its [routing](README.md#how-long-it-takes) allows. Each component is needed by the day that the operation which uses it starts. What can't start in time starts today, and is late.
5. What is bought is ordered as many days before as the supplier's `leadTimeDays` says: that of the first supplier in rank that gives one. Without one it is bought on the day that it is needed.

What is there on the day it is needed is in time.

## What can't be planned

One variant that can't be planned stops nothing else: it gets an `unplanned` line, and `reason` says why.

| `reason` | Why |
| --- | --- |
| `manufacturing.no-source` | It is not made here, and its product is archived or not purchasable. |
| `manufacturing.not-manufacturable` | The rule says to make it, and its product is not made here. |
| `manufacturing.no-bill` | It is to be made, and no bill is in effect on the day that it would start. |
| `manufacturing.phantom` | It is to be made, and is never put into stock. |
| `manufacturing.too-long` | Its work goes on for more than ten years, or no day is worked. |
| `manufacturing.too-many-lots` | It would take more than 100 lots of its fixed size at once. |

The whole run is refused for what these say:

| Code                           | Why                                                 |
| ------------------------------ | --------------------------------------------------- |
| `manufacturing.warehouse`      | The warehouse is archived, or is not the company's. |
| `manufacturing.cycle`          | The bills make something part of itself.            |
| `manufacturing.too-many-lines` | The plan has more than 5,000 lines.                 |

## Applying a plan

`apply` plans a [work order](README.md#work-orders) for each `make` line of a run. They stay `planned` until somebody releases them, and their `origin` names the run.

```ts
import { Effect } from "effect";
import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";

// Plans a warehouse, and the work orders that it needs.
export const replan = Effect.fnUntraced(function* (warehouseId: Location.WarehouseId) {
  const planning = yield* Planning.Planning;
  const { id } = yield* planning.run({ warehouseId });
  return yield* planning.apply(id);
});

console.log(Planning.actions.action("apply")); // "planning-run:apply"
```

- **Planning's own orders follow the plan.** What the next run says changes the orders that the last one made, and cancels those that nothing needs.
- **An order that somebody changed or released is theirs.** No plan changes it again, and each run plans around it. Its `expedite`, `defer` and `cancel` lines are for staff to see to.
- **Only the latest plan is applied.** Once the warehouse is planned again, or somebody changed or released one of its work orders, `apply` is refused with `manufacturing.superseded`: run it again, and apply that.
- **Each order commits by itself.** When one fails, those before it stay. Apply the run again to go on with the rest.

Whoever applies a plan needs `planning-run:apply`, and nothing for the work orders, which are made by the system principal `manufacturing.plan`.

### What is to be bought

`manufacturing.planning-run.applied` says that a run was applied. With purchasing, the subscriber `requestPurchases` of the provider's `manufacturing/PurchasingLink` then makes [suggestions](../purchasing/replenishment.md) of the `buy` lines, whose `source` is `planning`:

- Each variant gets one, for all that has to be ordered by the earliest day that any of it does. What comes after that is suggested by a later run.
- What somebody is buying and the run did not know of is taken off: orders that were not sent yet, and requisitions.
- What an earlier plan suggested and this one does not need is dismissed.

Planning keeps to the replenishment rules too. So a warehouse that is planned needs no `requestPurchases` of [inventory](../inventory/links.md#purchasing). With both, the one that spoke last says what is open for a variant.

## Running it on a schedule

`PlanningWorkflow.Plan` runs a plan and applies it. The same `run` of a warehouse is one execution, however often it is started, and it goes on after a restart. A warehouse that changes meanwhile is planned again.

```ts
import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as PlanningWorkflow from "@thomasfosterau/effect-biz/manufacturing/PlanningWorkflow";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as WorkflowScope from "@thomasfosterau/effect-biz/workflow/WorkflowScope";

// What your scheduler calls each night, for each warehouse.
export const planTonight = (
  scope: WorkflowScope.WorkflowScope,
  companyId: Tenancy.CompanyId,
  warehouseId: Location.WarehouseId,
  day: string,
) => PlanningWorkflow.Plan.execute({ scope, companyId, warehouseId, run: day }, { discard: true });

console.log(PlanningWorkflow.Plan.name); // "manufacturing.plan-warehouse"
```

The provider runs it: `PlanningRunner.layer` of `@thomasfosterau/effect-biz-orm` ([how](../orm/manufacturing.md#planning)).

## What it does not do yet

- It plans one warehouse, and moves nothing from another.
- It puts each job where its own lead time does, however busy the work centres are: [`load`](README.md#what-the-work-centres-have-to-do) shows that.
- By-products count once the order that makes them is released.
