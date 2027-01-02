# Serving inventory over the web (`./HttpApi` and `./Rpc`)

The services are served over [JSON:API and RPC](../core/api.md), in groups by who uses them, so a host adds only the ones it needs:

| HTTP group and handlers | RPC group and layer | RPC prefix | Serves |
| --- | --- | --- | --- |
| `WarehouseGroup`, `warehouseHandlers` | `WarehouseRpcs`, `layerWarehouse` | `warehouses.` | `Warehouses`, `Locations`, `InventorySettings` |
| `StockGroup`, `stockHandlers` | `StockRpcs`, `layerStock` | `inventory.` | `Stock`, `Lots`, `Reservations`, `Arrivals` |
| `ValuationGroup`, `valuationHandlers` | `ValuationRpcs`, `layerValuation` | `stock-valuation.` | `Valuations` |
| `DocumentGroup`, `documentHandlers` | `DocumentRpcs`, `layerDocument` | `stock-documents.` | `Receipts`, `Transfers`, `Adjustments`, `Stocktakes` |
| `ShipmentGroup`, `shipmentHandlers` | `ShipmentRpcs`, `layerShipment` | `shipments.` | `Shipments` |
| `PackingSlipGroup`, `packingSlipHandlers` | `PackingSlipRpcs`, `layerPackingSlip` | `packing-slips.` | `PackingSlipDocuments` |
| `RuleGroup`, `ruleHandlers` | `RuleRpcs`, `layerRule` | `replenishment.` | `ReplenishmentRules` |
| `ReportGroup`, `reportHandlers` | `ReportRpcs`, `layerReport` | `stock-reports.` | `StockReports` |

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

[The CRM's guide](../crm/apis.md) has a complete host, with its caller and its services.

- **Commands** are `POST /shipments/{id}/ship`, `POST /stock-receipts/{id}/post` and so on, with their input in `meta`. Those that change something stored need `meta.version`.
- **Posting and asking** are on their collections: `POST /stock-moves/post`, `POST /stock-levels/availability`, `POST /stock-costs/report`, `POST /stock-moves/movements`.
- **A company's settings** are `GET /inventory-settings`, a list of one, or of none before it has any, and `PATCH` with what to set in `meta`.
- **Printing** is `POST /shipments/{id}/packing-slip`, with a `locale` in `meta` if it is not to be the company's. It answers with the data that a template lays out.
- **Finding** takes `lotId`, `locationId`, `documentId` and the like beside `filter`. RPC's `holding` takes several of each.
- **Retries.** Whatever makes something new takes an `Idempotency-Key`, and so do `stock-moves/post` and `valuation-entries/land`. Provide `JsonApi.layerIdempotency` with a store that lasts.
- **These are for staff.** They say what stock costs, so give a customer endpoints of your own.
