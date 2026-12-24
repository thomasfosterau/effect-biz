# Storing inventory and serving it

The inventory repositories have a layer over a database, and the services have two web surfaces. Use either without the other.

## Storing it in a database (`./Sql`)

`Sql.layer` provides every repository of the module over Postgres, SQLite or Cloudflare D1, in place of each one's `layerMemory`. Create the tables with the SQL module's [migrator](../sql/migrations.md):

```ts
import { Effect, Layer } from "effect";
import * as CatalogueSql from "@thomasfosterau/effect-biz/catalogue/Sql";
import * as InventorySql from "@thomasfosterau/effect-biz/inventory/Sql";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
import * as WorkflowSql from "@thomasfosterau/effect-biz/workflow/Sql";

// What inventory, the catalogue and approvals need of the database.
const stores = Layer.mergeAll(
  InventorySql.layer,
  WorkflowSql.layer,
  CatalogueSql.layer,
  SqlOutbox.layer(),
).pipe(
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
);

const migrate = Migrator.run([
  Foundation.module,
  CatalogueSql.module,
  WorkflowSql.module,
  InventorySql.module,
]);

Effect.runPromise(migrate.pipe(Effect.provide(stores))).then((applied) =>
  console.log(applied.length > 0),
); // true
```

| Table (with the prefix `effect_biz_inventory_`) | Holds |
| --- | --- |
| `warehouses`, `locations`, `settings`, `lots` | One row for each. |
| `moves`, `valuation_entries` | The ledger, and what each move was worth. Rows are only added. |
| `levels`, `costs` | What there is by variant, location and lot, and what it is worth by variant. |
| `reservations`, `incoming` | What is promised, and what is to come, by the document's line. |
| `receipts`, `transfers`, `adjustments`, `stocktakes`, `shipments` | One row for each document, with its lines as JSON. |
| `replenishment_rules` | One row for each rule. |

Two moves of one variant change the same rows, so the later one is run again on what the first left. Nothing is sold twice, and nothing is lost.

Shipments keep the name and address they went to, and so personal data: privacy tooling must include that table.

## Web APIs (`./HttpApi` and `./Rpc`)

The services are served over [JSON:API and RPC](../core/api.md), in groups by who uses them, so a host adds only the ones it needs:

| HTTP group and handlers | RPC group and layer | RPC prefix | Serves |
| --- | --- | --- | --- |
| `WarehouseGroup`, `warehouseHandlers` | `WarehouseRpcs`, `layerWarehouse` | `warehouses.` | `Warehouses`, `Locations`, `InventorySettings` |
| `StockGroup`, `stockHandlers` | `StockRpcs`, `layerStock` | `inventory.` | `Stock`, `Lots`, `Reservations`, `Arrivals` |
| `ValuationGroup`, `valuationHandlers` | `ValuationRpcs`, `layerValuation` | `stock-valuation.` | `Valuations` |
| `DocumentGroup`, `documentHandlers` | `DocumentRpcs`, `layerDocument` | `stock-documents.` | `Receipts`, `Transfers`, `Adjustments`, `Stocktakes` |
| `ShipmentGroup`, `shipmentHandlers` | `ShipmentRpcs`, `layerShipment` | `shipments.` | `Shipments` |
| `RuleGroup`, `ruleHandlers` | `RuleRpcs`, `layerRule` | `replenishment.` | `ReplenishmentRules` |

`./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer.

```ts
import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
import * as InventoryHttpApi from "@thomasfosterau/effect-biz/inventory/HttpApi";

// The host's API, with the parts of inventory it uses among its groups.
const HostApi = HttpApi.make("host")
  .add(InventoryHttpApi.StockGroup)
  .add(InventoryHttpApi.ShipmentGroup);

export const StockLive = HttpApiBuilder.group(HostApi, "inventory", (handlers) =>
  handlers.handleAll(InventoryHttpApi.stockHandlers),
);
export const ShipmentsLive = HttpApiBuilder.group(HostApi, "shipments", (handlers) =>
  handlers.handleAll(InventoryHttpApi.shipmentHandlers),
);

console.log("/shipments/{id}/pick" in OpenApi.fromApi(HostApi).paths); // true
```

[The CRM's guide](../crm/storage-and-apis.md#web-apis-httpapi-and-rpc) has a complete host, with its caller and its services.

- **Commands** are `POST /shipments/{id}/ship`, `POST /stock-receipts/{id}/post` and so on, with their input in `meta`. Those that change something stored need `meta.version`.
- **Posting and asking** are on their collections: `POST /stock-moves/post`, `POST /stock-levels/availability`, `POST /stock-costs/report`.
- **A company's settings** are `GET /inventory-settings`, a list of one, or of none before it has any, and `PATCH` with what to set in `meta`.
- **Finding** takes `lotId`, `locationId`, `documentId` and the like beside `filter`. RPC's `holding` takes several of each.
- **Retries.** Whatever makes something new takes an `Idempotency-Key`, and so do `stock-moves/post` and `valuation-entries/land`. Provide `JsonApi.layerIdempotency` with a store that lasts.
- **These are for staff.** They say what stock costs, so give a customer endpoints of your own.
