# Manufacturing, in your database

`@thomasfosterau/effect-biz-orm/manufacturing/Manufacturing` is a provider of [manufacturing](../manufacturing/README.md): it keeps each company's bills of materials, routings and work centres in Postgres, SQLite or Cloudflare D1. `manufacturing/WorkOrders` keeps its work orders, and `manufacturing/Planning` its planning runs, forecasts and lot sizes.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package.

## Example

`Manufacturing.layer` provides `BillsOfMaterials`, `Routings` and `WorkCentres`, over the tables that `Manufacturing.module` makes. `describeTable` is the manufacturing guide's own example, which knows nothing of either:

```ts
import { Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Catalogue from "@thomasfosterau/effect-biz-orm/catalogue/Catalogue";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Manufacturing from "@thomasfosterau/effect-biz-orm/manufacturing/Manufacturing";

const each = Quantity.UnitCode.make("EA");
const metres = Quantity.UnitCode.make("MTR");

// Ten tables take 40 legs, and 28 m of edging with 5% more for what is cut off.
const describeTable = Effect.fnUntraced(function* (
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

const addProduct = Effect.fnUntraced(function* (
  name: string,
  baseUnit: Quantity.UnitCode,
  isManufacturable = false,
) {
  const products = yield* Products.Products;
  const { variants } = yield* products.create({
    name,
    kind: "stocked",
    baseUnit,
    isManufacturable,
  });
  return variants[0].id;
});

const program = Effect.gen(function* () {
  yield* Migrator.run([
    Foundation.module,
    PartyDirectory.module,
    Catalogue.module,
    Manufacturing.module,
  ]);
  const { id: companyId } = yield* Company.create({
    legalName: "Example Pty Ltd",
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: Currency.make("AUD"),
    country: Country.CountryCode.make("AU"),
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: new Rounding.RoundingPolicy({ mode: "half-from-zero", scale: 2 }),
  });
  const table = yield* addProduct("Table", each, true);
  const leg = yield* addProduct("Leg", each);
  const edging = yield* addProduct("Edging", metres);
  return yield* describeTable(table, leg, edging).pipe(Tenancy.withCompany(companyId));
});

const layer = Manufacturing.layer.pipe(
  Layer.provideMerge(Catalogue.layer({ rounding: "half-from-zero" })),
  Layer.provide(PartyDirectory.layer),
  Layer.provide([
    InventoryUsage.layerNone,
    ExchangeRate.layer([]),
    ProductCosts.layerNone, // or what stock cost: `CatalogueLink.layerCosts` of inventory
    Extension.layerEmpty,
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(SqlCompanies.layer),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(Layer.merge(Id.layer, Localisation.layerDefault)),
);

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // Revision 1 is active
```

Run the migrations with those of the host's other modules, before anything uses the services ([Migrations](../sql/migrations.md)). It reads products and units through their services, [as a system principal](reading-others.md): allow `manufacturing.look-up` `product:list` and `unit:list`, which `Manufacturing.lookUp` lists.

## Work orders

`WorkOrders.layer` of `@thomasfosterau/effect-biz-orm/manufacturing/WorkOrders` provides core's `WorkOrders` over the same tables. It is a layer of its own because it needs inventory: its `Warehouses`, `Reservations`, `Arrivals`, `Stock` and `Valuations`, which [`Inventory.layer`](inventory.md) provides. Each company needs a `NumberSequence` for `WorkOrder.documentType`.

It asks inventory as the system principal `manufacturing.run-orders` (`NAME` of core's `manufacturing/WorkOrders`), so whoever runs orders needs no permission for the stock. Permit that principal `warehouse:read`, `stock:post`, `stock-reservation:read`, `stock-reservation:request`, `stock-reservation:release`, `incoming-stock:read`, `incoming-stock:expect` and `stock-valuation:read`. Without them, orders fail with `Unavailable`.

An order is released in one transaction with its reservations and what is expected of it, and what it takes and makes is recorded in one with the moves.

## Planning

`Planning.layer` of `@thomasfosterau/effect-biz-orm/manufacturing/Planning` provides core's [`Planning`, `Forecasts` and `LotSizes`](../manufacturing/planning.md). It needs inventory and `WorkOrders` too, and keeps them in tables of their own: list `Planning.module` with `Manufacturing.module` in the migrations.

It reads inventory and the catalogue through their services, [as the system principal](reading-others.md) `manufacturing.plan`: allow it what `Planning.lookUp` lists. Without that, a run fails with `Unavailable`, and so does a new forecast or lot size.

A run reads all it needs before it writes, and holds nothing meanwhile. What moves while it reads is put right by the next run. Its lines are written with it, in one transaction. Applying it makes each work order in a transaction of its own, as one numbers no more than one.

Two more are for a host that has what they need:

- `manufacturing/PurchasingLink` loads purchasing. Its subscriber `requestPurchases` [suggests what an applied plan is to buy](../manufacturing/planning.md#what-is-to-be-bought). Allow `PurchasingLink.lookUp` with the others.
- `manufacturing/PlanningRunner` runs the [workflow](../manufacturing/planning.md#running-it-on-a-schedule) that plans and applies, on the host's [engine](../workflow/README.md).

```ts
import { Effect, Layer } from "effect";
import * as PlanningRunner from "@thomasfosterau/effect-biz-orm/manufacturing/PlanningRunner";
import * as PurchasingLink from "@thomasfosterau/effect-biz-orm/manufacturing/PurchasingLink";

// Beside your other subscribers and workflows.
export const subscribers = Effect.all([PurchasingLink.requestPurchases]);
export const workflows = Layer.mergeAll(PlanningRunner.layer);

console.log(PurchasingLink.lookUp.name); // "manufacturing.request-purchases"
```

## What the host allows

The products and units that a bill or a routing names, and a routing's work centres, are read without a permission of their own. What something costs is shown to whoever has `bill-of-materials:cost`, and asks for none of inventory's or of the work centres'.

Which days are worked comes from the host's `HolidayCalendars`: give `Localisation.layer` a locale with the holidays of the company's country, or none are kept.

## How it is kept

- **One row for each revision**, in `effect_biz_manufacturing_boms`, with its components and by-products as JSON.
- **A revision's number** is one bill's alone within its company and variant: a unique index holds it, and of two drafted at once the later takes the next.
- **The variants a bill uses** are in `effect_biz_manufacturing_bom_uses`, alternates included, written anew with the bill.
- **Work centres** are in `effect_biz_manufacturing_work_centres`, where a unique index holds a code within its company, whatever its case.
- **Routings** are in `effect_biz_manufacturing_routings`, one row for each revision, numbered as bills are. The work centres they use are in `effect_biz_manufacturing_routing_centres`.
- **Work orders** are in `effect_biz_manufacturing_work_orders`, with what they were released with and what was done for them as JSON. A unique index holds a number within its company.
- **What orders cost** is in `effect_biz_manufacturing_work_order_costs`: a row for each time something was added to it, which never changes. What their stock cost is inventory's alone.
- **Planning runs** are in `effect_biz_manufacturing_planning_runs`, and their lines in `effect_biz_manufacturing_plan_lines`. Nothing takes old ones away.
- **Forecasts** are in `effect_biz_manufacturing_forecasts`, and **lot sizes** in `effect_biz_manufacturing_lot_sizes`, where a unique index holds one for each warehouse and variant, archived or not.
- **Ids** are UUIDs. Any other is `NotFound`.
