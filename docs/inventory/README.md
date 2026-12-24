# Inventory

Inventory for effect-biz: warehouses and their locations, a ledger of every move of stock, what is promised to whom, lots and serial numbers, what stock is worth, and the documents that move it.

It keeps the [catalogue](../catalogue/README.md)'s variants that are `stocked`, in each product's base unit. It joins [sales](../sales/README.md) and [purchasing](../purchasing/README.md) through their events, and works without either.

Every command and read is authorised by effect-auth's `Authorizer`. Install `@thomasfosterau/effect-auth`, an optional peer of the package.

The guides: [warehouses and stock](stock.md), [reservations](reservations.md), [receipts, transfers and counts](documents.md), [shipments](shipments.md), [what stock is worth](valuation.md), [replenishment](replenishment.md), [sales, purchasing and the catalogue](links.md), [storage and web APIs](storage-and-apis.md).

## Example

Mugs that come in, are set aside for an order, and leave:

```ts
import { Array as Arr, BigDecimal, Effect, Layer, Option } from "effect";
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
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as AttributeRepository from "@thomasfosterau/effect-biz/catalogue/AttributeRepository";
import * as CategoryRepository from "@thomasfosterau/effect-biz/catalogue/CategoryRepository";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as ProductRepository from "@thomasfosterau/effect-biz/catalogue/ProductRepository";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as UnitRepository from "@thomasfosterau/effect-biz/catalogue/UnitRepository";
import * as Carriers from "@thomasfosterau/effect-biz/inventory/Carriers";
import * as IncomingStockRepository from "@thomasfosterau/effect-biz/inventory/IncomingStockRepository";
import * as InventorySettings from "@thomasfosterau/effect-biz/inventory/InventorySettings";
import * as LocationRepository from "@thomasfosterau/effect-biz/inventory/LocationRepository";
import * as LotRepository from "@thomasfosterau/effect-biz/inventory/LotRepository";
import * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
import * as ReservationRepository from "@thomasfosterau/effect-biz/inventory/ReservationRepository";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as SettingsRepository from "@thomasfosterau/effect-biz/inventory/SettingsRepository";
import * as Shipment from "@thomasfosterau/effect-biz/inventory/Shipment";
import * as ShipmentRepository from "@thomasfosterau/effect-biz/inventory/ShipmentRepository";
import * as Shipments from "@thomasfosterau/effect-biz/inventory/Shipments";
import * as ShippingAddresses from "@thomasfosterau/effect-biz/inventory/ShippingAddresses";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as StockCostRepository from "@thomasfosterau/effect-biz/inventory/StockCostRepository";
import * as StockLevelRepository from "@thomasfosterau/effect-biz/inventory/StockLevelRepository";
import * as StockMoveRepository from "@thomasfosterau/effect-biz/inventory/StockMoveRepository";
import * as StockReceipt from "@thomasfosterau/effect-biz/inventory/StockReceipt";
import * as StockReceiptRepository from "@thomasfosterau/effect-biz/inventory/StockReceiptRepository";
import * as ValuationEntryRepository from "@thomasfosterau/effect-biz/inventory/ValuationEntryRepository";
import * as WarehouseRepository from "@thomasfosterau/effect-biz/inventory/WarehouseRepository";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";

const AUD = Currency.make("AUD");
const EACH = Quantity.UnitCode.make("EA");
const mugs = (amount: string) =>
  new Quantity.Quantity({ amount: Decimal.make(amount), unit: EACH });

const keep = Effect.gen(function* () {
  const companyId = yield* Tenancy.currentCompany;
  const products = yield* Products.Products;
  const settings = yield* InventorySettings.InventorySettings;
  const warehouses = yield* Warehouses.Warehouses;
  const receipts = yield* Receipts.Receipts;
  const reservations = yield* Reservations.Reservations;
  const shipments = yield* Shipments.Shipments;
  const stock = yield* Stock.Stock;

  const mug = yield* products.create({ name: "Mug", kind: "stocked", baseUnit: EACH });
  const { id: variantId } = yield* Effect.fromOption(Arr.head(mug.variants));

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
  return yield* Tenancy.withCompany(keep, companyId);
});

const stores = Layer.mergeAll(
  NumberSequence.layerMemory.pipe(Layer.provideMerge(Company.layerMemory)),
  AttributeRepository.layerMemory,
  CategoryRepository.layerMemory,
  ProductRepository.layerMemory,
  UnitRepository.layerMemory,
  WarehouseRepository.layerMemory,
  LocationRepository.layerMemory,
  SettingsRepository.layerMemory,
  LotRepository.layerMemory,
  StockMoveRepository.layerMemory,
  StockLevelRepository.layerMemory,
  ReservationRepository.layerMemory,
  StockCostRepository.layerMemory,
  ValuationEntryRepository.layerMemory,
  IncomingStockRepository.layerMemory,
  StockReceiptRepository.layerMemory,
  ShipmentRepository.layerMemory,
);

const layer = Layer.mergeAll(
  Products.layer,
  InventorySettings.layer,
  Warehouses.layer,
  Receipts.layer,
  Reservations.layer,
  Shipments.layer,
  Stock.layer,
).pipe(
  Layer.provide([
    InventoryUsage.layerNone, // `CatalogueLink.layerUsage` beside a real catalogue
    Carriers.layerNone, // your carriers
    ShippingAddresses.layerNone, // `SalesLink.layerShippingAddresses`
    ExchangeRate.layer([]), // the rates of goods bought in another currency
    Extension.layerEmpty,
    EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(stores),
  Layer.provideMerge(UnitOfWork.layerMemory),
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

## What the host gives

| Port or setting | What it answers |
| --- | --- |
| `InventorySettings.configure` | How a company's stock is [valued](valuation.md), once, before anything moves; and what may go below nothing, or leave after it expired. |
| `./inventory/Carriers` | What carriers ask, their labels, and where a shipment is. `layerNone` for a company that writes tracking numbers down. |
| `./inventory/ShippingAddresses` | Where an order goes: `SalesLink.layerShippingAddresses`, or `layerNone`. |
| `./inventory/AllocationStrategy` | Who is promised stock first, and which lot. Without one: whoever wants it soonest, and what expires first. |
| An [approval policy](../workflow/approvals.md) for `StockAdjustment.ENTITY` and one for `Stocktake.ENTITY` | Who approves a correction that is worth more than the settings' `approveAbove`. |
| `ExchangeRate` | The rate that goods bought in another currency are valued at. |

Give each company number sequences for the `documentType` of `StockReceipt`, `StockTransfer`, `StockAdjustment`, `Stocktake` and `Shipment`.

## What the host runs

Give these subscribers to the host's `Dispatcher`:

- `InventorySubscriber.applyDecisions` takes each approval decision to its adjustment or stocktake. **Without it, whatever waits for a person waits for ever.**
- `InventorySubscriber.evaluateRules` signals when a warehouse [runs low](replenishment.md).
- Those of `./inventory/SalesLink` and `./inventory/PurchasingLink`, beside [sales and purchasing](links.md).

On a schedule, for each company: `Stocktakes.openDue` for [cycle counts](documents.md#stocktakes), and `ReplenishmentRules.evaluate` for rules with seasons.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./inventory/Warehouses`, `./inventory/Locations`, `./inventory/InventorySettings` | Where stock is, and how a company keeps it. |
| `./inventory/Stock` | The ledger: `post`, `reverse`, `moves`, `levels`, `availability` and `asOf`. |
| `./inventory/Lots` | Lots and serial numbers: `register`, `update`, `trace` and the reads. |
| `./inventory/Reservations` | What is promised: `request`, `release`, `allocate` and the reads. |
| `./inventory/Arrivals` | What is to come: `expect` and `find`. |
| `./inventory/Valuations` | What stock is worth: `report`, `setStandard`, `land`, `revalue`, `entries` and `costs`. |
| `./inventory/Receipts`, `./inventory/Transfers`, `./inventory/Adjustments`, `./inventory/Stocktakes`, `./inventory/Shipments` | The documents that move stock. |
| `./inventory/ReplenishmentRules` | When a warehouse has too little. |
| `./inventory/InventorySubscriber`, `./inventory/SalesLink`, `./inventory/PurchasingLink`, `./inventory/CatalogueLink` | The subscribers, and the ports of other modules that inventory answers. `SalesLink` and `PurchasingLink` load those modules, so they are not in the barrel. |
| `./inventory/Carriers`, `./inventory/ShippingAddresses`, `./inventory/AllocationStrategy` | The ports. |
| `./inventory/Warehouse`, `./inventory/StockMove`, `./inventory/Shipment` and the like | The entities and the commands' inputs, each with its `…Event` and its `…Repository` with a `layerMemory`. |
| `./inventory/StockRecord` | What they have in common: amounts, places, sources and marks. |
| `./inventory/Sql` | The repositories over Postgres, SQLite and Cloudflare D1: the tables' migrations (`module`) and `layer`. |
| `./inventory/HttpApi`, `./inventory/Rpc` | The services over [JSON:API and RPC](storage-and-apis.md#web-apis-httpapi-and-rpc). |

Each service module has its action catalogue (`actions`) and its `layer`.
