# Inventory

Inventory for effect-biz: warehouses and their locations, a ledger of every move of stock, what is promised to whom, lots and serial numbers, what stock is worth, and the documents that move it.

It keeps the [catalogue](../catalogue/README.md)'s variants that are `stocked`, in each product's base unit. It joins [sales](../sales/README.md) and [purchasing](../purchasing/README.md) through their events, and works without either.

Every command and read is authorised by effect-auth's `Authorizer`. Install `@thomasfosterau/effect-auth`, an optional peer of the package.

The guides: [warehouses and stock](stock.md), [reservations](reservations.md), [receipts, transfers and counts](documents.md), [shipments](shipments.md), [what stock is worth](valuation.md), [replenishment](replenishment.md), [sales, purchasing and the catalogue](links.md), [the ledger](ledger.md), [reports of what moved](reports.md), [web APIs](apis.md).

## Example

Mugs that come in, are set aside for an order, and leave:

```ts
import { Array, BigDecimal, Effect } from "effect";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as InventorySettings from "@thomasfosterau/effect-biz/inventory/InventorySettings";
import * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as Shipments from "@thomasfosterau/effect-biz/inventory/Shipments";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";

const AUD = Currency.make("AUD");
const EACH = Quantity.UnitCode.make("EA");
const mugs = (amount: string) =>
  new Quantity.Quantity({ amount: Decimal.make(amount), unit: EACH });

export const keepMugs = Effect.gen(function* () {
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

console.log(Effect.isEffect(keepMugs)); // true
```

It says nothing of who keeps the stock. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores it in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/inventory.md) runs this same program.
- **Somewhere else.** Each service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## What the host gives

| Port or setting | What it answers |
| --- | --- |
| `InventorySettings.configure` | How a company's stock is [valued](valuation.md), once, before anything moves; and what may go below nothing, or leave after it expired. |
| `./inventory/Carriers` | What carriers ask, their labels, and where a shipment is. `layerNone` for a company that writes tracking numbers down. |
| `./inventory/ShippingAddresses` | Where an order goes: `SalesLink.layerShippingAddresses`, or `layerNone`. |
| `./inventory/PackingSlipDocuments`' `ShippedOrders` | What an order is called, for a [packing slip](shipments.md#packing-slips). `layerNoOrders` knows none. |
| `./inventory/AllocationStrategy` | Who is promised stock first, and which lot. Without one: whoever wants it soonest, and what expires first. |
| An [approval policy](../workflow/approvals.md) for `StockAdjustment.ENTITY` and one for `Stocktake.ENTITY` | Who approves a correction that is worth more than the settings' `approveAbove`. |
| `ExchangeRate` | The rate that goods bought in another currency are valued at. |

Give each company number sequences for the `documentType` of `StockReceipt`, `StockTransfer`, `StockAdjustment`, `Stocktake` and `Shipment`.

## What the host runs

Give these subscribers to the host's `Dispatcher`:

- `InventorySubscriber.applyDecisions` takes each approval decision to its adjustment or stocktake. **Without it, whatever waits for a person waits for ever.**
- `InventorySubscriber.evaluateRules` signals when a warehouse [runs low](replenishment.md).
- Those of `SalesLink` and `PurchasingLink`, beside [sales and purchasing](links.md).
- `LedgerLink.postValuations`, to [post what stock is worth to the ledger](ledger.md).
- `StockReports.projectMovements`, to keep up the [reports of what moved](reports.md).

But for the last two, which work with any provider, they come with the provider: those named here are `@thomasfosterau/effect-biz-orm`'s.

On a schedule, for each company: `Stocktakes.openDue` for [cycle counts](documents.md#stocktakes), and `ReplenishmentRules.evaluate` for rules with seasons.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./inventory/Warehouses`, `./inventory/Locations`, `./inventory/InventorySettings` | Where stock is, and how a company keeps it. |
| `./inventory/Stock` | The ledger: `post`, `open`, `reverse`, `moves`, `levels`, `availability` and `asOf`. |
| `./inventory/Withdrawals`, `./inventory/Withdrawal` | Takes goods out of stock for another module, such as [assets](../assets/README.md#from-stock), and says what they were worth. No web API serves it. |
| `./inventory/Lots` | Lots and serial numbers: `register`, `update`, `trace` and the reads. |
| `./inventory/Reservations` | What is promised: `request`, `release`, `allocate` and the reads. |
| `./inventory/Arrivals` | What is to come: `expect` and `find`. |
| `./inventory/Valuations` | What stock is worth: `report`, `setStandard`, `land`, `revalue`, `entries` and `costs`. |
| `./inventory/Receipts`, `./inventory/Transfers`, `./inventory/Adjustments`, `./inventory/Stocktakes`, `./inventory/Shipments` | The documents that move stock. |
| `./inventory/PackingSlipDocuments`, `./inventory/PackingSlipDocument` | What a [packing slip](shipments.md#packing-slips) prints, and the service that gives it. |
| `./inventory/ReplenishmentRules` | When a warehouse has too little. |
| `./inventory/Carriers`, `./inventory/ShippingAddresses`, `./inventory/AllocationStrategy` | The ports. |
| `./inventory/Warehouse`, `./inventory/StockMove`, `./inventory/Shipment` and the like | The entities and the commands' inputs, each with its `…Event`. |
| `./inventory/StockRecord` | What they have in common: amounts, places, sources and marks. |
| `./inventory/WarehouseImporter`, `./inventory/OpeningStockImporter` | Warehouses, locations and opening stock [from files](../imports/README.md#stock-and-open-orders). |
| `./inventory/LedgerLink` | What stock is worth, posted to the [ledger](ledger.md) and compared with it. |
| `./inventory/StockReports` | What [moved into and out of each warehouse](reports.md), added up by day, product and the like. |
| `./inventory/HttpApi`, `./inventory/Rpc` | The services over [JSON:API and RPC](apis.md). |

Each service module has its action catalogue (`actions`), and the `make` and `Implementation` of a provider.
