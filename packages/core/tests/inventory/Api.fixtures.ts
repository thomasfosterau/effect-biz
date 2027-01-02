import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Auth from "@thomasfosterau/effect-auth";
import type * as Adjustments from "@thomasfosterau/effect-biz/inventory/Adjustments";
import type * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import type * as InventorySettings from "@thomasfosterau/effect-biz/inventory/InventorySettings";
import type * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import type * as Lots from "@thomasfosterau/effect-biz/inventory/Lots";
import type * as PackingSlipDocuments from "@thomasfosterau/effect-biz/inventory/PackingSlipDocuments";
import type * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
import type * as ReplenishmentRules from "@thomasfosterau/effect-biz/inventory/ReplenishmentRules";
import type * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import type * as Shipments from "@thomasfosterau/effect-biz/inventory/Shipments";
import type * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import type * as StockReports from "@thomasfosterau/effect-biz/inventory/StockReports";
import type * as Stocktakes from "@thomasfosterau/effect-biz/inventory/Stocktakes";
import type * as Transfers from "@thomasfosterau/effect-biz/inventory/Transfers";
import type * as Valuations from "@thomasfosterau/effect-biz/inventory/Valuations";
import type * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as InventoryHttpApi from "@thomasfosterau/effect-biz/inventory/HttpApi";
import * as InventoryRpc from "@thomasfosterau/effect-biz/inventory/Rpc";
import { tenant } from "../catalogue/fixtures.ts";
import { signInTo, surfaces } from "../host.fixtures.ts";

/** A host that serves every part of inventory. */
export const HostApi = HttpApi.make("host")
  .add(InventoryHttpApi.WarehouseGroup)
  .add(InventoryHttpApi.StockGroup)
  .add(InventoryHttpApi.ValuationGroup)
  .add(InventoryHttpApi.DocumentGroup)
  .add(InventoryHttpApi.ShipmentGroup)
  .add(InventoryHttpApi.PackingSlipGroup)
  .add(InventoryHttpApi.RuleGroup)
  .add(InventoryHttpApi.ReportGroup);

/** Makes the requests that follow come from a principal of the current company. */
export const signIn = signInTo(tenant);

/** A user of the host's. */
export const user = (id: string) => Auth.Entity.ref("User", id);

/** What the handlers of inventory call. */
type Services =
  | Adjustments.Adjustments
  | Arrivals.Arrivals
  | InventorySettings.InventorySettings
  | Locations.Locations
  | Lots.Lots
  | PackingSlipDocuments.PackingSlipDocuments
  | Receipts.Receipts
  | ReplenishmentRules.ReplenishmentRules
  | Reservations.Reservations
  | Shipments.Shipments
  | Stock.Stock
  | StockReports.StockReports
  | Stocktakes.Stocktakes
  | Transfers.Transfers
  | Valuations.Valuations
  | Warehouses.Warehouses;

/** The inventory services over both surfaces. */
export const hostOver = <A, E>(services: Layer.Layer<Services | A, E>) =>
  Layer.mergeAll(
    Layer.mergeAll(
      HttpApiBuilder.group(HostApi, "warehouses", (handlers) =>
        handlers.handleAll(InventoryHttpApi.warehouseHandlers),
      ),
      HttpApiBuilder.group(HostApi, "inventory", (handlers) =>
        handlers.handleAll(InventoryHttpApi.stockHandlers),
      ),
      HttpApiBuilder.group(HostApi, "stock-valuation", (handlers) =>
        handlers.handleAll(InventoryHttpApi.valuationHandlers),
      ),
      HttpApiBuilder.group(HostApi, "stock-documents", (handlers) =>
        handlers.handleAll(InventoryHttpApi.documentHandlers),
      ),
      HttpApiBuilder.group(HostApi, "shipments", (handlers) =>
        handlers.handleAll(InventoryHttpApi.shipmentHandlers),
      ),
      HttpApiBuilder.group(HostApi, "packing-slips", (handlers) =>
        handlers.handleAll(InventoryHttpApi.packingSlipHandlers),
      ),
      HttpApiBuilder.group(HostApi, "replenishment", (handlers) =>
        handlers.handleAll(InventoryHttpApi.ruleHandlers),
      ),
      HttpApiBuilder.group(HostApi, "stock-reports", (handlers) =>
        handlers.handleAll(InventoryHttpApi.reportHandlers),
      ),
    ).pipe(HttpRouter.provideRequest(services)),
    InventoryRpc.layerWarehouse,
    InventoryRpc.layerStock,
    InventoryRpc.layerValuation,
    InventoryRpc.layerDocument,
    InventoryRpc.layerShipment,
    InventoryRpc.layerPackingSlip,
    InventoryRpc.layerRule,
    InventoryRpc.layerReport,
  ).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** Every RPC of inventory. */
export const rpcs = InventoryRpc.WarehouseRpcs.merge(
  InventoryRpc.StockRpcs,
  InventoryRpc.ValuationRpcs,
  InventoryRpc.DocumentRpcs,
  InventoryRpc.ShipmentRpcs,
  InventoryRpc.PackingSlipRpcs,
  InventoryRpc.RuleRpcs,
  InventoryRpc.ReportRpcs,
);

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, [
      "warehouses",
      "inventory",
      "stock-valuation",
      "stock-documents",
      "shipments",
      "packing-slips",
      "replenishment",
      "stock-reports",
    ]),
    rpc: RpcTest.makeClient(rpcs),
  },
  { concurrency: 1 },
);
