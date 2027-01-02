# Inventory, in your database

`@thomasfosterau/effect-biz-orm/inventory/Inventory` is a provider of [inventory](../inventory/README.md): it keeps each company's stock in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package that inventory needs.

## Example

`Inventory.layer` provides every service of inventory, over the tables that `Inventory.module` makes. `keepMugs` is the inventory guide's own example, which knows nothing of either:

```ts
import { Array, BigDecimal, Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Carriers from "@thomasfosterau/effect-biz/inventory/Carriers";
import * as InventorySettings from "@thomasfosterau/effect-biz/inventory/InventorySettings";
import * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as Shipment from "@thomasfosterau/effect-biz/inventory/Shipment";
import * as Shipments from "@thomasfosterau/effect-biz/inventory/Shipments";
import * as ShippingAddresses from "@thomasfosterau/effect-biz/inventory/ShippingAddresses";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as StockReceipt from "@thomasfosterau/effect-biz/inventory/StockReceipt";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as Catalogue from "@thomasfosterau/effect-biz-orm/catalogue/Catalogue";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz-orm/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as OrgChart from "@thomasfosterau/effect-biz/workflow/OrgChart";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as Inventory from "@thomasfosterau/effect-biz-orm/inventory/Inventory";
import * as Workflow from "@thomasfosterau/effect-biz-orm/workflow/Workflow";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";

const AUD = Currency.make("AUD");
const EACH = Quantity.UnitCode.make("EA");
const mugs = (amount: string) =>
  new Quantity.Quantity({ amount: Decimal.make(amount), unit: EACH });

const keepMugs = Effect.gen(function* () {
  const companyId = yield* Tenancy.currentCompany;
  const products = yield* Products.Products;
  const settings = yield* InventorySettings.InventorySettings;
  const warehouses = yield* Warehouses.Warehouses;
  const receipts = yield* Receipts.Receipts;
  const reservations = yield* Reservations.Reservations;
  const shipments = yield* Shipments.Shipments;
  const stock = yield* Stock.Stock;

  const mug = yield* products.create({ name: "Mug", kind: "stocked", baseUnit: EACH });
  const { id: variantId } = yield* Effect.fromOption(Array.head(mug.variants));

  // A company says how its stock is valued once, before anything moves.
  yield* settings.configure({ valuation: { method: "fifo" } });
  const { id: warehouseId } = yield* warehouses.create({ code: "SYD", name: "Sydney" });

  const receipt = yield* receipts.create({
    warehouseId,
    lines: [{ variantId, quantity: mugs("10"), unitCost: Money.make(Decimal.make("4"), AUD) }],
  });
  yield* receipts.post(receipt.id);

  // An order's needs: `SalesLink.reserveOrders` says them for a sales order.
  yield* reservations.request({
    companyId,
    demand: "sales-order",
    documentId: "SO-1",
    lines: [{ lineId: "1", variantId, quantity: mugs("4"), warehouseId }],
  });

  const { id } = yield* shipments.create({ warehouseId, documentIds: ["SO-1"] });
  yield* shipments.pick(id);
  yield* shipments.pack(id);
  const { number, status } = yield* shipments.ship(id);

  const available = yield* stock.availability({ companyId, variantIds: [variantId] });
  return `${number}: ${status}, ${available.map(({ onHand }) => BigDecimal.format(onHand))} left`;
});

const program = Effect.gen(function* () {
  yield* Migrator.run([
    Foundation.module,
    PartyDirectory.module,
    Catalogue.module,
    Workflow.module,
    Inventory.module,
  ]);
  const { id: companyId } = yield* Company.create({
    legalName: "Example Pty Ltd",
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: AUD,
    country: Country.CountryCode.make("AU"),
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: new Rounding.RoundingPolicy({ mode: "half-from-zero", scale: 2 }),
  });
  // A company numbers its documents, once: when it is set up.
  for (const [documentType, pattern] of [
    [StockReceipt.documentType, "GR-{#}"],
    [Shipment.documentType, "SH-{#}"],
  ] as const) {
    yield* NumberSequence.define({
      companyId,
      documentType,
      pattern: NumberSequence.Pattern.make(pattern),
    });
  }
  return yield* Tenancy.withCompany(keepMugs, companyId);
});

const layer = Inventory.layer.pipe(
  Layer.provideMerge(Catalogue.layer({ rounding: "half-from-zero" })),
  Layer.provide(PartyDirectory.layer),
  Layer.provide(Workflow.layer),
  Layer.provide([
    InventoryUsage.layerNone, // `CatalogueLink.layerUsage` beside a real catalogue
    ProductCosts.layerNone, // `CatalogueLink.layerCosts`
    Carriers.layerNone, // your carriers
    ShippingAddresses.layerNone, // `SalesLink.layerShippingAddresses`
    OrgChart.layerEmpty, // who approves for whom
    ExchangeRate.layer([]), // the rates of goods bought in another currency
    Extension.layerEmpty,
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(SqlNumberSequences.layer.pipe(Layer.provideMerge(SqlCompanies.layer))),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(Localisation.layerDefault),
  Layer.provideMerge(Id.layer),
);

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // SH-0001: shipped, 6 left
```

Run the migrations with those of the host's other modules, before anything uses inventory ([Migrations](../sql/migrations.md)). It reads products and units through their services, [as a system principal](reading-others.md): allow `inventory.look-up` `product:list` and `unit:list`, which `Inventory.lookUp` lists. It asks `Approvals` about corrections as the caller.

## Subscribers

Inventory learns of orders from their events, and signals from its own. Give the host's `Dispatcher` those it needs, which [the guide to the other modules](../inventory/links.md) describes:

```ts
import * as InventorySubscriber from "@thomasfosterau/effect-biz-orm/inventory/InventorySubscriber";
import * as PurchasingLink from "@thomasfosterau/effect-biz-orm/inventory/PurchasingLink";
import * as SalesLink from "@thomasfosterau/effect-biz-orm/inventory/SalesLink";

// Beside your other subscribers, in the host's `Dispatcher`.
export const subscribers = [
  InventorySubscriber.applyDecisions,
  InventorySubscriber.evaluateRules,
  SalesLink.reserveOrders,
  SalesLink.recordFulfilment,
  SalesLink.recordDeliveries,
  SalesLink.receiveReturns,
  PurchasingLink.expectOrders,
  PurchasingLink.recordReceipts,
  PurchasingLink.requestPurchases,
];

console.log(subscribers.length); // 9
```

`./inventory/CatalogueLink` answers the catalogue's `InventoryUsage` and `ProductCosts`. `SalesLink` and `PurchasingLink` load those modules, and read their orders as system principals of their own: `inventory.follow-sales` needs `sales-order:read`, and `inventory.follow-purchases` `purchase-order:read` (`SalesLink.lookUp`, `PurchasingLink.lookUp`).

## One journal a day

`./inventory/DailyJournals` keeps the choice of [one journal a day](../inventory/ledger.md#one-journal-a-day), and what is collected until the day is over. It is apart from `Inventory`: a host that offers the choice adds its `module` to `Migrator.run` and provides its `layer`.

```ts
import * as DailyJournals from "@thomasfosterau/effect-biz-orm/inventory/DailyJournals";

console.log(DailyJournals.module.name); // inventory-daily-journals
```

## How it is kept

| Table (with the prefix `effect_biz_inventory_`) | Holds |
| --- | --- |
| `warehouses`, `locations`, `settings`, `lots` | One row for each. |
| `moves`, `valuation_entries` | The ledger, and what each move was worth. Rows are only added. |
| `levels`, `costs` | What there is by variant, location and lot, and what it is worth by variant. |
| `reservations`, `incoming` | What is promised, and what is to come, by the document's line. |
| `receipts`, `transfers`, `adjustments`, `stocktakes`, `shipments` | One row for each document, with its lines as JSON. |
| `replenishment_rules` | One row for each rule. |
| `daily_journals`, `stock_days` | What each company chose, and one row for each day that has one journal: what it comes to by purpose, not by posting. Made by `DailyJournals.module`. |
| `stock_movements` | What each move adds to the [report of what moved](../inventory/reports.md). Made by `StockReports.module`. |

Two moves of one variant change the same rows, so the later one is run again on what the first left. Nothing is sold twice, and nothing is lost.

Shipments keep the name and address they went to, and so personal data: privacy tooling must include that table.

## The reports

`@thomasfosterau/effect-biz-orm/inventory/StockReports` keeps the [report of what moved](../inventory/reports.md). It is apart from `Inventory`, for a host that wants it: give `StockReports.module` to `Migrator.run`, and its `layer` to core's.

```ts
import { Layer } from "effect";
import * as StockReports from "@thomasfosterau/effect-biz/inventory/StockReports";
import * as SqlStockReports from "@thomasfosterau/effect-biz-orm/inventory/StockReports";

export const reports = StockReports.layer.pipe(Layer.provideMerge(SqlStockReports.layer));

console.log(SqlStockReports.module.name); // inventory-reports
```

It has up to two rows for each move, one for each warehouse. They may all be deleted and written again with `StockReports.rebuildMovements`.
