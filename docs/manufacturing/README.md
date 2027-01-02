# Manufacturing

Manufacturing: bills of materials, which say what a product is made from and what that comes to, and routings, which say what work it takes and at which work centres; and work orders, which have some of it made.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { Effect } from "effect";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";

const each = Quantity.UnitCode.make("EA");
const metres = Quantity.UnitCode.make("MTR");

// Ten tables take 40 legs, and 28 m of edging with 5% more for what is cut off.
export const describeTable = Effect.fnUntraced(function* (
  table: Product.VariantId,
  leg: Product.VariantId,
  edging: Product.VariantId,
) {
  const bills = yield* BillsOfMaterials.BillsOfMaterials;
  const draft = yield* bills.create({
    variantId: table,
    quantity: new Quantity.Quantity({ amount: Decimal.make("10"), unit: each }),
    components: [
      {
        variantId: leg,
        quantity: new Quantity.Quantity({ amount: Decimal.make("40"), unit: each }),
      },
      {
        variantId: edging,
        quantity: new Quantity.Quantity({ amount: Decimal.make("28"), unit: metres }),
        scrap: new Percentage.Percentage({ value: Decimal.make("5") }),
      },
    ],
  });
  const { revision, status } = yield* bills.activate(draft.id);

  return `Revision ${revision} is ${status}`;
});

console.log(BillsOfMaterials.actions.action("activate")); // "bill-of-materials:activate"
```

It says nothing of who keeps them. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/manufacturing.md) runs this same program.
- **Somewhere else.** Each service's `make` (`BillsOfMaterials.make`, `Routings.make`, `WorkCentres.make`, `WorkOrders.make`) takes what a provider does ([Providers](../core/providers.md)).

## A bill's life

A bill is one company's, and for one variant of a [product](../catalogue/README.md) that `isManufacturable`. Each is a revision: a variant's first bill is revision 1, and the next that is drafted is 2.

| Status     | What may be done                                                                  |
| ---------- | --------------------------------------------------------------------------------- |
| `draft`    | `update`, `activate`, `archive`.                                                  |
| `active`   | `activate` again, to change its days; `retire`. What it is made of never changes. |
| `obsolete` | `archive`. It is in effect on no day.                                             |

To change a recipe, `revise` the bill: that drafts the next revision with all that is on it, whatever its status. A component keeps its id from one revision to the next, so that you can tell what changed.

## Which one is in effect

`activate` puts a bill into effect from a day (`from`: today in the company's time zone unless you give one), for good or until its last day (`until`).

`BillOfMaterials.inEffect` says which of a variant's bills is in effect on a day: of the active ones, the one that started last. So a new revision takes over on its first day, and nothing has to be done to the one before. When the new one has a last day, the one before is in effect again after it.

Give `create` an `activate` to draft a bill and put it into effect in one step, such as one that a program made: it then asks for both permissions, and nothing is drafted when it cannot be put into effect. A routing takes the same.

`retire` takes a bill out of effect for every day, also those gone by. To stop using one after a day, `activate` it `until` then.

## Components

A component's `quantity` is how much of it ends up in the whole `quantity` of the bill, in any unit its product converts.

- **`scrap`** is what is used up on top of that: 5% of 100 m takes 105 m.
- **`isOptional`** components are used only when somebody asks for them.
- **`alternates`** may be used in its place, the first to turn to first. Each says how much of it does what the component does.
- **`operation`** is the code of the [routing's operation](#routings) that uses it. Nothing checks that a routing has one.

`isPhantom` is for a variant that is only ever made on the way to something else, and never put into stock.

`byProducts` are what else comes of the work. Each says its `costShare`: nothing for what is only left over, and more for a co-product that bears part of the cost.

`update` replaces all of the components, or all of the by-products, when it is given any. Give a component its `id` to keep it.

## What is refused

| Code | Why |
| --- | --- |
| `manufacturing.not-manufacturable` | The product is not one the business makes, or is a kit or a service. |
| `manufacturing.kit` | A component, an alternate or a by-product is a kit. Name what is in it. |
| `manufacturing.cycle` | The variant would be part of itself, by way of bills that are in effect on the bill's first day or later. A draft has no days, so only bills with no last day count. |
| `manufacturing.cost-shares` | The by-products bear more than all of the cost. |
| `manufacturing.no-components` | It is activated with nothing to make it from. |
| `manufacturing.days` | Its last day is before its first. |
| `catalogue.undefined-conversion`, `catalogue.unknown-unit` | A quantity is in a unit that its product doesn't convert, or that nobody has. |

Two people who each activate one half of a cycle at the same moment are not stopped. What is worked out from those bills is then refused (`manufacturing.cycle`).

## Finding them

`find` takes a variant, a product, a company, a status or a revision, and `componentVariantIds`: the bills that use one of these variants, as a component or as an alternate.

Ask for where a variant is used further up with [`whereUsed`](#where-something-is-used).

## What making something takes

`explode` goes down from a variant through the bills that are in effect on a day, and lists what making some of it takes:

```ts
import { Array, BigDecimal, Effect } from "effect";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";

// A line for each thing used, indented by how far down it is.
export const shoppingList = Effect.fnUntraced(function* (variantId: Product.VariantId) {
  const bills = yield* BillsOfMaterials.BillsOfMaterials;
  const quantity = new Quantity.Quantity({
    amount: Decimal.make("3"),
    unit: Quantity.UnitCode.make("EA"),
  });
  const { lines } = yield* bills.explode({ variantId, quantity });

  return Array.map(
    lines,
    (line) =>
      `${"  ".repeat(line.path.length - 1)}${line.variantId}: ${BigDecimal.format(line.quantity.amount)} ${line.quantity.unit}`,
  );
});

console.log(BillsOfMaterials.actions.action("list")); // "bill-of-materials:list"
```

- **Each component is followed by what it takes itself**, if a bill makes it. `path` names the components from the top down to it.
- **Quantities are in the product's own unit**, scrap included, and are rounded up to what that unit counts. What is below is worked out from the rounded amount: whoever needs 13.2 rails makes 14, and needs steel for 14.
- **A phantom is never counted**, so what it takes is worked out from the exact amount.
- **`depth: "one"`** stops after one level, which is what an order to make it takes. It still goes through phantoms.
- **`choices`** names the optional components to use, and the alternates to use in place of others. Without it there are none.
- **`billOfMaterialsId`** tries a bill that is not in effect, such as a draft.
- **`byProducts`** are what else comes of it, rounded down.

## Where something is used

`whereUsed` goes up from a variant, and lists the bills in effect on a day that use it, then those that use what they make, and so on. An alternate is a use too (`isAlternate`). `depth: "one"` stops at the bills that use the variant itself.

## What it costs to make

`rollUpCost` adds up what the components of a bill cost, in the company's base currency. A component that is made costs what its own bill comes to, and any other what the catalogue's [`ProductCosts`](../catalogue/pricing.md) port says: what its stock cost, with inventory's `CatalogueLink.layerCosts`. By-products take off the share that they bear.

It is for the bill's whole quantity (`cost`) and for one (`unitCost`), by the exact quantities: a fraction of a rail costs a fraction. Each amount is rounded half-even to 8 decimals. It is not recorded anywhere.

The work is in it too, when a [routing](#routings) of what is made is in effect: what an hour of its work centre costs, for as long as each operation takes. An operation's setup is shared over the routing's `quantity`, so that one in a usual batch costs the same however many a bill makes. `operations` says what each comes to, and `routingId` which routing it was, or `None` where the work costs nothing for want of one. Components that are made have their own work in what they cost. Queues and moves cost nothing. Give a `routingId` to try a draft.

It asks for a permission of its own, `bill-of-materials:cost`.

## What they are refused for

| Code | Why |
| --- | --- |
| `manufacturing.no-bill` | No bill of the variant is in effect on the day. |
| `manufacturing.choice` | A choice is for no component of the bills that are used, or for a variant that is none of its alternates. |
| `manufacturing.too-many-lines` | An explosion comes to more than 10,000 lines. |
| `manufacturing.no-cost` | Nothing says what some of what is used costs. `variantIds` names them. |

## Work centres

A work centre is where a company does its work: a saw, a bench, a team.

- **`code`** is what documents name it by. It never changes, and no two of a company's are alike, whatever their case.
- **`hoursPerDay`** is how long it works on a working day, and **`subdivision`** the state or province whose holidays it keeps.
- **`stations`** is how many jobs it can do at once.
- **`efficiency`** is how fast the work goes there: at 80%, it takes 1.25 times as long as a routing says.
- **`rates`** are what an hour of a job costs in `labour`, `machine` and `overhead`, in the company's base currency. Whoever may read a work centre sees them.

A work centre keeps no history: what changes counts from then on, for every day, in costs and in lead times. An archived one is refused on a routing that is drafted, changed or activated. Routings that are active already go on with it.

## Routings

A routing says how a variant is made, one operation after another. It is a revision of its own beside the bill's, with [the same life](#a-bills-life) and the same rule for [which one is in effect](#which-one-is-in-effect).

```ts
import { Effect } from "effect";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Routings from "@thomasfosterau/effect-biz/manufacturing/Routings";
import * as WorkCentres from "@thomasfosterau/effect-biz/manufacturing/WorkCentres";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";

// Ten tables take 15 minutes to set up for, and then two hours at the bench.
export const routeTable = Effect.fnUntraced(function* (table: Product.VariantId) {
  const centres = yield* WorkCentres.WorkCentres;
  const routings = yield* Routings.Routings;
  const bench = yield* centres.create({
    code: "BENCH",
    name: "Assembly bench",
    hoursPerDay: Decimal.make("7.6"),
    rates: { labour: Money.make(Decimal.make("45"), Currency.make("AUD")) },
  });
  const draft = yield* routings.create({
    variantId: table,
    quantity: new Quantity.Quantity({
      amount: Decimal.make("10"),
      unit: Quantity.UnitCode.make("EA"),
    }),
    operations: [
      {
        code: "ASSEMBLE",
        workCentreId: bench.id,
        setupMinutes: Decimal.make("15"),
        runMinutes: Decimal.make("120"),
      },
    ],
  });
  return yield* routings.activate(draft.id);
});

console.log(Routings.actions.action("activate")); // "routing:activate"
```

Its `quantity` is a usual batch. Each operation has a `code`, which no other of the routing has, and its times in minutes:

| Time           | What it is                                                  |
| -------------- | ----------------------------------------------------------- |
| `queueMinutes` | Waiting at the work centre first.                           |
| `setupMinutes` | Getting ready, once however much is made.                   |
| `runMinutes`   | The work itself, for the routing's whole `quantity`.        |
| `moveMinutes`  | Going on to the next operation, drying or cooling included. |

`update` replaces all of the operations when it is given any. `find` takes `workCentreIds`: the routings with an operation at one of them.

| Code | Why it is refused |
| --- | --- |
| `manufacturing.not-manufacturable` | The product is not one the business makes, or is a kit or a service. |
| `manufacturing.work-centre` | A work centre is archived, or is not the company's. |
| `manufacturing.no-operations` | It is activated with nothing to do. |
| `manufacturing.days` | Its last day is before its first. |
| `manufacturing.currency` | A work centre's rate is not in the company's base currency. |

## How long it takes

`leadTime` says which days each operation is done on, and when all of it starts and ends. Give `from` to go on from a day, `due` to go back from the end of one, or neither to start today.

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Routings from "@thomasfosterau/effect-biz/manufacturing/Routings";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";

// The last day on which work on 50 tables may start, to have them by the end of July.
export const latestStart = Effect.fnUntraced(function* (table: Product.VariantId) {
  const routings = yield* Routings.Routings;
  const { startsOn } = yield* routings.leadTime({
    variantId: table,
    quantity: new Quantity.Quantity({
      amount: Decimal.make("50"),
      unit: Quantity.UnitCode.make("EA"),
    }),
    due: CalendarDate.CalendarDate.make("2026-07-31"),
  });

  return startsOn;
});
```

- **The operations follow one another**, each on one station: nothing is split between stations, and all of it moves on together.
- **All of the times are working time.** What is left at the end of a day goes on the next day that the work centre works. Which days those are is for the host's [`HolidayCalendars`](../core/localisation.md) to say, in the company's country and the work centre's `subdivision`.
- **Efficiency is for setups and runs**, not for queues and moves. The setup is counted once, however much is made.
- **A part of a day is a part of any work centre's day.** Work that leaves one at noon is at the next with half of its day to go, however many hours that has.
- **It is for the variant alone.** What its components take to make or to buy is not in it.
- **The routing is the one in effect on the day given**, unless `routingId` names another.

## What the work centres have to do

`load` puts some jobs where their lead times put them, and adds up what that leaves each work centre to do on each day of a period (`loadMinutes`), beside what all of its stations can do (`capacityMinutes`). Queues and moves are no load.

Each job is put there as though it were the only one. A day with more load than capacity is one where they don't fit, and nothing moves them. Give `workCentreIds` to see those work centres alone, also where there is nothing to do.

Both ask for `routing:list`, and refuse what these say:

| Code                       | Why                                                            |
| -------------------------- | -------------------------------------------------------------- |
| `manufacturing.no-routing` | No routing of the variant is in effect on the day.             |
| `manufacturing.too-long`   | The work goes on for more than ten years, or no day is worked. |

## Work orders

A work order has some of a variant made in one [warehouse](../inventory/README.md), by a day.

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";

// Has 50 tables made by the end of July, starting as late as that allows.
export const makeTables = Effect.fnUntraced(function* (
  table: Product.VariantId,
  warehouseId: Location.WarehouseId,
) {
  const orders = yield* WorkOrders.WorkOrders;
  const planned = yield* orders.create({
    variantId: table,
    warehouseId,
    quantity: new Quantity.Quantity({
      amount: Decimal.make("50"),
      unit: Quantity.UnitCode.make("EA"),
    }),
    dueOn: CalendarDate.CalendarDate.make("2026-07-31"),
  });
  return yield* orders.release(planned.id);
});

console.log(WorkOrders.actions.action("release")); // "work-order:release"
```

| Status        | What may be done                                                             |
| ------------- | ---------------------------------------------------------------------------- |
| `planned`     | `update`, `release`, `cancel`.                                               |
| `released`    | `consume`, `report`, `produce`, each of which puts it in progress; `cancel`. |
| `in-progress` | `consume`, `report`, `produce`, `complete`.                                  |
| `completed`   | `consume` and `report`, for what was forgotten; `close`.                     |
| `closed`      | Nothing.                                                                     |
| `cancelled`   | Nothing.                                                                     |

- **Give the day it starts, or the day it is due**, and the other is worked out as [`leadTime`](#how-long-it-takes) does. With neither, it starts today; with both, they stay as they are. Without a routing it is done the day it starts. `update` moves the days only when it is given one.
- **`quantity`** is kept in the product's own unit.
- **`billOfMaterialsId` and `routingId`** name what to make it by. Without them it is what is in effect when it is released.
- **`choices`** are [what the bill leaves open](#what-making-something-takes).
- **`origin`** says what it is made for: a run of planning, or a line of a sales order. `find` takes `originIds`.
- **What is made for a sales order is its own first.** As it goes into stock it is set aside for that line (or, without a `lineId`, for any line of that order), ahead of others who want it sooner. What the line doesn't need is shared out as ever. Nothing plans such an order for you.
- **Its number** is from the company's `NumberSequence` for `WorkOrder.documentType`.

### Releasing one

`release` keeps a `plan` on the order: the bill and the routing that are in effect on the day it starts, or today if that is later, with all that they say. What is revised after that changes nothing of it.

- **`components`** are what it takes, each with the code of the operation that uses it. What goes into a phantom is listed in its place.
- **`operations`** are the work, and the days it is to be done on.
- **`byProducts`** are what else comes of it.

What it takes is [reserved](../inventory/README.md) in its warehouse, by the day that its operation starts, and what it makes is expected there. An order may be released before all of that is there: the rest is reserved as it comes in. Only products that are `stocked` are; the rest are listed with `isStocked: false`.

`cancel` frees what was reserved, and expects nothing more. An order that work was done for is completed instead.

### Doing the work

Each command adds to the order's `progress`, which says what was taken, how long it took and what was made so far.

- **`consume`** takes components out of stock. Without `lines` it takes all that is left of the plan. A line names a component of the plan by its `id`, and takes it from where it is set aside for the order. Give it a `lotId` to take that lot, and a `locationId` to take it from there, set aside or not. More may be taken than the plan says, with a `locationId`.
- **`report`** adds to the minutes that an operation took. Less than zero takes back a mistake.
- **`produce`** puts what was made into stock: a line for each lot of it, where the warehouse keeps stock unless a line says. What is `scrapped` counts as made, and never goes into stock. `byProducts` name what else came of it. More may be made than was ordered.
- **`produce` with `takesComponents`** also takes what all that was made so far uses, less what was taken already: its share of the plan, rounded up to what the unit counts.
- **`complete`** frees what is still reserved, and expects nothing more.

What is made goes into stock at what [`rollUpCost`](#what-it-costs-to-make) said of it when the order was released, and a by-product at the share that it bears. A line may say another `unitCost`. When something had no cost then, it is worth what inventory last valued it at, and one that was never in stock needs a `unitCost`.

`close` ends it, once its costs are all in: see [what one cost](#what-one-cost).

A component that is not `isStocked` is recorded, and nothing moves. What an order moved can't be reversed with `Stock.reverse`: put it right with an adjustment.

| Code | Why it is refused |
| --- | --- |
| `manufacturing.not-manufacturable` | The product is not one the business makes, or is a kit or a service. |
| `manufacturing.warehouse` | The warehouse is archived, or is not the company's. |
| `manufacturing.days` | It is due before it starts. |
| `manufacturing.no-bill` | It is released, and no bill of the variant is in effect. |
| `manufacturing.phantom` | It is released, and the variant is never put into stock. |
| `manufacturing.revision` | It is released with a bill or a routing that is a draft or archived. |
| `manufacturing.too-many-lines` | It is released, and takes more than 500 components, or a command moves more than 500 things at once. |
| `manufacturing.not-set-aside` | Less is set aside than is to be taken, and the line has no `locationId`. |
| `manufacturing.nothing-to-take` | `consume` has no `lines`, and everything was taken. |
| `manufacturing.nothing-made` | `produce` says of nothing that it was made. |
| `manufacturing.unknown-line` | The plan has no such component or by-product. |
| `manufacturing.unknown-operation` | The plan has no such operation. |
| `manufacturing.minutes` | `report` takes back more than was reported. |

### What one cost

`cost` says what an order cost so far against what it was to, in the company's base currency:

```ts
import { BigDecimal, Effect, Option } from "effect";
import type * as WorkOrder from "@thomasfosterau/effect-biz/manufacturing/WorkOrder";
import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";

// Closes an order, and says what each thing cost that was to cost less.
export const closeAndExplain = Effect.fnUntraced(function* (id: WorkOrder.WorkOrderId) {
  const orders = yield* WorkOrders.WorkOrders;
  yield* orders.close(id);
  const { elements } = yield* orders.cost(id);

  return elements.filter(({ planned, spent }) =>
    Option.exists(planned, ({ amount }) => BigDecimal.isGreaterThan(spent.amount, amount)),
  );
});

console.log(WorkOrders.actions.action("cost")); // "work-order:cost"
```

- **`elements`** set the `material`, `labour`, `machine` and `overhead` that were spent against what was planned for the whole order. The plan is from when it was released: its components at what each cost then, and its operations at the rates of their work centres.
- **Stock costs what [inventory](../inventory/valuation.md) took it out at.** Time costs what its work centre does when it is reported: a later change of the rates counts for what is reported after it. Taking time back takes back what it cost.
- **A component that isn't stocked** costs what [`ProductCosts`](../catalogue/pricing.md) says on the day it is taken. When nothing says that, it is named in `uncosted`, and `spent` is without it.
- **`made`** is what all that was made went into stock at. `difference` is what was spent beyond that.

What was made never changes its worth for what the work turned out to cost. `close` expenses the difference instead. It is for a `completed` order, and nothing more can be recorded on one that is closed. What inventory finds out later about the cost of stock that an order took is an expense there, and not the order's.

Both have a permission of their own, and `consume`, `report` and `produce` tell whoever does them nothing of what they cost.

To have it in the general ledger, see [Work orders in the ledger](ledger.md).

## Planning

[`Planning`](planning.md) works out what a warehouse is to make and buy, and by when, for all that is promised of its stock and [thought to be sold](planning.md#forecasts), in [lots](planning.md#lot-sizes) of the size that you set. [Apply](planning.md#applying-a-plan) a plan to have its work orders planned and its purchases suggested, or have a [workflow](planning.md#running-it-on-a-schedule) do so on a schedule.

## What it does not do yet

`load` is for the jobs that it is given: it does not read the orders.

## Events

`manufacturing.bill-of-materials.created`, `.updated`, `.activated`, `.retired`, `.archived` and `.restored`, and the same of `manufacturing.routing`. They carry ids, the revision and its days. `manufacturing.work-centre.created`, `.updated`, `.archived` and `.restored` carry the work centre's id and code.

`manufacturing.work-order.created`, `.updated`, `.released`, `.consumed`, `.reported`, `.produced`, `.completed`, `.closed` and `.cancelled` say which order, how much of what it makes, where, for what and by when. `.consumed` adds what was taken, `.produced` what was made, `.reported` how long an operation took, and `.completed` what was made in all. The first two carry the id of inventory's posting. `manufacturing.work-order.cost-recorded` says that something was added to what an order cost, by the id of the record, and never how much.

`manufacturing.planning-run.completed` says which warehouse was planned, and how many lines of each kind there are. `.applied` says the same once its work orders are planned, each time that the run is applied.

`manufacturing.forecast.created`, `.updated`, `.archived` and `.restored` carry what is thought to be sold, where, how much and when. The same of `manufacturing.lot-size` say which variant and warehouse it is of.

`auditTrail` of `BillOfMaterialsEvent`, `RoutingEvent`, `WorkCentreEvent`, `WorkOrderEvent`, `PlanningRunEvent`, `ForecastEvent` and `LotSizeEvent` are their lists for `AuditTrail.subscriber`.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./manufacturing/BillsOfMaterials` | The service, its `actions`, and the `make` and `Implementation` of a provider. |
| `./manufacturing/BillOfMaterials` | The `BillOfMaterials` entity, which one is in effect, and the commands' inputs. |
| `./manufacturing/WorkOrderCost` | What a work order cost, and the records behind it. |
| `./manufacturing/LedgerLink` | [What work orders cost, in the general ledger](ledger.md). |
| `./manufacturing/Explosion` | What making something takes, and where something is used. |
| `./manufacturing/RolledUpCost` | What making something costs. |
| `./manufacturing/Routings`, `./manufacturing/WorkCentres`, `./manufacturing/WorkOrders`, `./manufacturing/Planning`, `./manufacturing/Forecasts`, `./manufacturing/LotSizes` | The other services, as `BillsOfMaterials`. |
| `./manufacturing/Routing`, `./manufacturing/WorkCentre`, `./manufacturing/WorkOrder`, `./manufacturing/PlanningRun`, `./manufacturing/Forecast`, `./manufacturing/LotSize` | Their entities and the commands' inputs. |
| `./manufacturing/BillOfMaterialsEvent`, `./manufacturing/RoutingEvent`, `./manufacturing/WorkCentreEvent`, `./manufacturing/WorkOrderEvent`, `./manufacturing/PlanningRunEvent`, `./manufacturing/ForecastEvent`, `./manufacturing/LotSizeEvent` | The domain events their commands record. |
| `./manufacturing/PlanningWorkflow` | The workflow that plans a warehouse and applies the plan. |
| `./manufacturing/LeadTime`, `./manufacturing/WorkLoad` | What is asked, and what is answered, of lead times and of the load. |
| `./manufacturing/HttpApi`, `./manufacturing/Rpc` | The services over [JSON:API and RPC](../core/api.md). `./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer. |
