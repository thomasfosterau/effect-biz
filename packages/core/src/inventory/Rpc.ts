/**
 * Inventory over `effect/rpc`, in groups by who uses them, so that a host
 * serves the parts it needs.
 *
 * See {@link layerWarehouse} for an example.
 *
 * @module
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Api from "../Api.js";
import * as Audit from "../Audit.js";
import * as Report from "../Report.js";
import * as Printed from "../Document.js";
import * as Carriers from "./Carriers.js";
import * as IncomingStock from "./IncomingStock.js";
import * as Location from "./Location.js";
import * as Lot from "./Lot.js";
import * as Lots from "./Lots.js";
import { PackingSlipDocument } from "./PackingSlipDocument.js";
import * as ReplenishmentRule from "./ReplenishmentRule.js";
import * as Reservation from "./Reservation.js";
import * as Settings from "./Settings.js";
import * as Shipment from "./Shipment.js";
import * as StockAdjustment from "./StockAdjustment.js";
import * as StockCost from "./StockCost.js";
import * as StockLevel from "./StockLevel.js";
import * as StockMove from "./StockMove.js";
import * as StockReceipt from "./StockReceipt.js";
import * as StockRecord from "./StockRecord.js";
import * as StockReports from "./StockReports.js";
import * as StockTransfer from "./StockTransfer.js";
import * as Stocktake from "./Stocktake.js";
import * as ValuationEntry from "./ValuationEntry.js";
import * as Warehouse from "./Warehouse.js";
import * as Internal from "./internal/api.js";

const error = Api.Errors;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** Every command and query of `Warehouses`, `Locations` and `InventorySettings`. */
export const WarehouseRpcs = RpcGroup.make(
  Rpc.make("warehouse.create", {
    payload: Warehouse.CreateInput,
    success: Warehouse.Warehouse,
    error,
  }),
  Rpc.make("warehouse.get", {
    payload: { id: Warehouse.WarehouseId },
    success: Warehouse.Warehouse,
    error,
  }),
  Rpc.make("warehouse.list", {
    payload: Internal.ListWarehouses,
    success: Api.page(Warehouse.Warehouse),
    error,
  }),
  Rpc.make("warehouse.update", {
    payload: { id: Warehouse.WarehouseId, input: Warehouse.UpdateInput, version },
    success: Warehouse.Warehouse,
    error,
  }),
  Rpc.make("warehouse.archive", {
    payload: { id: Warehouse.WarehouseId, version },
    success: Warehouse.Warehouse,
    error,
  }),
  Rpc.make("warehouse.restore", {
    payload: { id: Warehouse.WarehouseId, version },
    success: Warehouse.Warehouse,
    error,
  }),
  Rpc.make("location.create", { payload: Location.CreateInput, success: Location.Location, error }),
  Rpc.make("location.get", {
    payload: { id: Location.LocationId },
    success: Location.Location,
    error,
  }),
  Rpc.make("location.list", {
    payload: Internal.SearchLocations,
    success: Api.page(Location.Location),
    error,
  }),
  Rpc.make("location.update", {
    payload: { id: Location.LocationId, input: Location.UpdateInput, version },
    success: Location.Location,
    error,
  }),
  Rpc.make("location.move", {
    payload: {
      id: Location.LocationId,
      parentId: Schema.OptionFromNullOr(Location.LocationId),
      version,
    },
    success: Location.Location,
    error,
  }),
  Rpc.make("location.archive", {
    payload: { id: Location.LocationId, version },
    success: Location.Location,
    error,
  }),
  Rpc.make("location.restore", {
    payload: { id: Location.LocationId, version },
    success: Location.Location,
    error,
  }),
  Rpc.make("settings.get", { success: Schema.OptionFromNullOr(Settings.Settings), error }),
  Rpc.make("settings.configure", {
    payload: Settings.ConfigureInput,
    success: Settings.Settings,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("warehouses.")
  .middleware(Api.RpcContext);

/** Every command and query of `Stock`, `Lots`, `Reservations` and `Arrivals`. */
export const StockRpcs = RpcGroup.make(
  Rpc.make("stock.post", { payload: StockMove.PostInput, success: StockMove.Posting, error }),
  Rpc.make("stock.open", { payload: StockMove.OpenInput, success: StockMove.Posting, error }),
  Rpc.make("stock.reverse", { payload: StockMove.ReverseInput, success: StockMove.Posting, error }),
  Rpc.make("stock.moves", {
    payload: Internal.SearchMoves,
    success: Api.page(StockMove.StockMove),
    error,
  }),
  Rpc.make("stock.levels", {
    payload: Internal.SearchLevels,
    success: Api.page(StockLevel.StockLevel),
    error,
  }),
  Rpc.make("stock.availability", {
    payload: StockLevel.AvailabilityInput,
    success: Schema.Array(StockLevel.Availability),
    error,
  }),
  Rpc.make("stock.as-of", {
    payload: StockLevel.AsOfInput,
    success: Schema.Array(StockLevel.Held),
    error,
  }),
  Rpc.make("lot.register", { payload: Lot.RegisterInput, success: Lot.Lot, error }),
  Rpc.make("lot.get", { payload: { id: Lot.LotId }, success: Lot.Lot, error }),
  Rpc.make("lot.list", { payload: Internal.SearchLots, success: Api.page(Lot.Lot), error }),
  Rpc.make("lot.update", {
    payload: { id: Lot.LotId, input: Lot.UpdateInput, version },
    success: Lot.Lot,
    error,
  }),
  Rpc.make("lot.trace", {
    payload: { id: Lot.LotId, direction: Lots.Direction },
    success: Lots.Trace,
    error,
  }),
  Rpc.make("reservation.request", {
    payload: Reservation.RequestInput,
    success: Schema.Array(Reservation.Reservation),
    error,
  }),
  Rpc.make("reservation.release", {
    payload: Reservation.ReleaseInput,
    success: Schema.Array(Reservation.Reservation),
    error,
  }),
  Rpc.make("reservation.allocate", { payload: Reservation.AllocateInput, error }),
  Rpc.make("reservation.get", {
    payload: { id: Reservation.ReservationId },
    success: Reservation.Reservation,
    error,
  }),
  Rpc.make("reservation.list", {
    payload: Internal.ListReservations,
    success: Api.page(Reservation.Reservation),
    error,
  }),
  Rpc.make("arrival.expect", {
    payload: IncomingStock.ExpectInput,
    success: Schema.Array(IncomingStock.IncomingStock),
    error,
  }),
  Rpc.make("arrival.list", {
    payload: Internal.ListIncoming,
    success: Api.page(IncomingStock.IncomingStock),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("inventory.")
  .middleware(Api.RpcContext);

/** Every command and query of `Valuations`. */
export const ValuationRpcs = RpcGroup.make(
  Rpc.make("valuation.set-standard", {
    payload: StockCost.StandardInput,
    success: StockCost.StockCost,
    error,
  }),
  Rpc.make("valuation.land", {
    payload: StockCost.LandInput,
    success: Schema.Array(ValuationEntry.ValuationEntry),
    error,
  }),
  Rpc.make("valuation.revalue", { payload: StockCost.RevalueInput, success: Schema.Int, error }),
  Rpc.make("valuation.report", {
    payload: StockCost.ReportInput,
    success: StockCost.Report,
    error,
  }),
  Rpc.make("valuation.entries", {
    payload: Internal.SearchEntries,
    success: Api.page(ValuationEntry.ValuationEntry),
    error,
  }),
  Rpc.make("valuation.costs", {
    payload: Internal.ListCosts,
    success: Api.page(StockCost.StockCost),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("stock-valuation.")
  .middleware(Api.RpcContext);

/** Every command and query of `Receipts`, `Transfers`, `Adjustments` and `Stocktakes`. */
export const DocumentRpcs = RpcGroup.make(
  Rpc.make("receipt.create", {
    payload: StockReceipt.CreateInput,
    success: StockReceipt.StockReceipt,
    error,
  }),
  Rpc.make("receipt.get", {
    payload: { id: StockReceipt.ReceiptId },
    success: StockReceipt.StockReceipt,
    error,
  }),
  Rpc.make("receipt.list", {
    payload: Internal.SearchReceipts,
    success: Api.page(StockReceipt.StockReceipt),
    error,
  }),
  Rpc.make("receipt.update", {
    payload: { id: StockReceipt.ReceiptId, input: StockReceipt.UpdateInput, version },
    success: StockReceipt.StockReceipt,
    error,
  }),
  Rpc.make("receipt.post", {
    payload: { id: StockReceipt.ReceiptId, version },
    success: StockReceipt.StockReceipt,
    error,
  }),
  Rpc.make("receipt.inspect", {
    payload: { id: StockReceipt.ReceiptId, input: StockReceipt.InspectInput, version },
    success: StockReceipt.StockReceipt,
    error,
  }),
  Rpc.make("receipt.put-away", {
    payload: { id: StockReceipt.ReceiptId, input: StockReceipt.PutAwayInput, version },
    success: StockReceipt.StockReceipt,
    error,
  }),
  Rpc.make("receipt.cancel", {
    payload: { id: StockReceipt.ReceiptId, reason: Schema.optionalKey(StockRecord.Text), version },
    success: StockReceipt.StockReceipt,
    error,
  }),
  Rpc.make("transfer.create", {
    payload: StockTransfer.CreateInput,
    success: StockTransfer.StockTransfer,
    error,
  }),
  Rpc.make("transfer.get", {
    payload: { id: StockTransfer.TransferId },
    success: StockTransfer.StockTransfer,
    error,
  }),
  Rpc.make("transfer.list", {
    payload: Internal.ListTransfers,
    success: Api.page(StockTransfer.StockTransfer),
    error,
  }),
  Rpc.make("transfer.update", {
    payload: { id: StockTransfer.TransferId, input: StockTransfer.UpdateInput, version },
    success: StockTransfer.StockTransfer,
    error,
  }),
  Rpc.make("transfer.confirm", {
    payload: { id: StockTransfer.TransferId, version },
    success: StockTransfer.StockTransfer,
    error,
  }),
  Rpc.make("transfer.ship", {
    payload: { id: StockTransfer.TransferId, version },
    success: StockTransfer.StockTransfer,
    error,
  }),
  Rpc.make("transfer.receive", {
    payload: {
      id: StockTransfer.TransferId,
      input: Schema.optionalKey(StockTransfer.ReceiveInput),
      version,
    },
    success: StockTransfer.StockTransfer,
    error,
  }),
  Rpc.make("transfer.close", {
    payload: { id: StockTransfer.TransferId, version },
    success: StockTransfer.StockTransfer,
    error,
  }),
  Rpc.make("transfer.cancel", {
    payload: {
      id: StockTransfer.TransferId,
      reason: Schema.optionalKey(StockRecord.Text),
      version,
    },
    success: StockTransfer.StockTransfer,
    error,
  }),
  Rpc.make("adjustment.create", {
    payload: StockAdjustment.CreateInput,
    success: StockAdjustment.StockAdjustment,
    error,
  }),
  Rpc.make("adjustment.get", {
    payload: { id: StockAdjustment.AdjustmentId },
    success: StockAdjustment.StockAdjustment,
    error,
  }),
  Rpc.make("adjustment.list", {
    payload: Internal.ListAdjustments,
    success: Api.page(StockAdjustment.StockAdjustment),
    error,
  }),
  Rpc.make("adjustment.update", {
    payload: { id: StockAdjustment.AdjustmentId, input: StockAdjustment.UpdateInput, version },
    success: StockAdjustment.StockAdjustment,
    error,
  }),
  Rpc.make("adjustment.submit", {
    payload: {
      id: StockAdjustment.AdjustmentId,
      comment: Schema.optionalKey(StockRecord.Text),
      version,
    },
    success: StockAdjustment.StockAdjustment,
    error,
  }),
  Rpc.make("adjustment.cancel", {
    payload: { id: StockAdjustment.AdjustmentId, version },
    success: StockAdjustment.StockAdjustment,
    error,
  }),
  Rpc.make("stocktake.open", { payload: Stocktake.OpenInput, success: Stocktake.Stocktake, error }),
  Rpc.make("stocktake.open-due", {
    payload: Stocktake.CycleInput,
    success: Schema.OptionFromNullOr(Stocktake.Stocktake),
    error,
  }),
  Rpc.make("stocktake.get", {
    payload: { id: Stocktake.StocktakeId },
    success: Stocktake.Stocktake,
    error,
  }),
  Rpc.make("stocktake.list", {
    payload: Internal.ListStocktakes,
    success: Api.page(Stocktake.Stocktake),
    error,
  }),
  Rpc.make("stocktake.count", {
    payload: { id: Stocktake.StocktakeId, input: Stocktake.CountInput, version },
    success: Stocktake.Stocktake,
    error,
  }),
  Rpc.make("stocktake.submit", {
    payload: {
      id: Stocktake.StocktakeId,
      input: Schema.optionalKey(Schema.Struct(Internal.submission)),
      version,
    },
    success: Stocktake.Stocktake,
    error,
  }),
  Rpc.make("stocktake.cancel", {
    payload: { id: Stocktake.StocktakeId, version },
    success: Stocktake.Stocktake,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("stock-documents.")
  .middleware(Api.RpcContext);

/** Every command and query of `Shipments`. */
export const ShipmentRpcs = RpcGroup.make(
  Rpc.make("shipment.create", { payload: Shipment.CreateInput, success: Shipment.Shipment, error }),
  Rpc.make("shipment.get", {
    payload: { id: Shipment.ShipmentId },
    success: Shipment.Shipment,
    error,
  }),
  Rpc.make("shipment.list", {
    payload: Internal.SearchShipments,
    success: Api.page(Shipment.Shipment),
    error,
  }),
  Rpc.make("shipment.update", {
    payload: { id: Shipment.ShipmentId, input: Shipment.UpdateInput, version },
    success: Shipment.Shipment,
    error,
  }),
  Rpc.make("shipment.start", {
    payload: { id: Shipment.ShipmentId, version },
    success: Shipment.Shipment,
    error,
  }),
  Rpc.make("shipment.pick-list", {
    payload: { ids: Schema.NonEmptyArray(Shipment.ShipmentId) },
    success: Shipment.PickList,
    error,
  }),
  Rpc.make("shipment.pick", {
    payload: { id: Shipment.ShipmentId, input: Schema.optionalKey(Shipment.PickInput), version },
    success: Shipment.Shipment,
    error,
  }),
  Rpc.make("shipment.pack", {
    payload: { id: Shipment.ShipmentId, input: Schema.optionalKey(Shipment.PackInput), version },
    success: Shipment.Shipment,
    error,
  }),
  Rpc.make("shipment.quote", {
    payload: { id: Shipment.ShipmentId },
    success: Schema.Array(Carriers.Quote),
    error,
  }),
  Rpc.make("shipment.book", {
    payload: { id: Shipment.ShipmentId, input: Shipment.BookInput, version },
    success: Shipment.Shipment,
    error,
  }),
  Rpc.make("shipment.ship", {
    payload: { id: Shipment.ShipmentId, input: Schema.optionalKey(Shipment.ShipInput), version },
    success: Shipment.Shipment,
    error,
  }),
  Rpc.make("shipment.track", {
    payload: { id: Shipment.ShipmentId },
    success: Carriers.Tracking,
    error,
  }),
  Rpc.make("shipment.deliver", {
    payload: { id: Shipment.ShipmentId, version },
    success: Shipment.Shipment,
    error,
  }),
  Rpc.make("shipment.cancel", {
    payload: { id: Shipment.ShipmentId, reason: Schema.optionalKey(StockRecord.Text), version },
    success: Shipment.Shipment,
    error,
  }),
  Rpc.make("shipment.delivery-note", {
    payload: { id: Shipment.ShipmentId },
    success: Shipment.DeliveryNote,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("shipments.")
  .middleware(Api.RpcContext);

/** The query of `PackingSlipDocuments`. */
export const PackingSlipRpcs = RpcGroup.make(
  Rpc.make("shipment.packing-slip", {
    payload: { id: Shipment.ShipmentId, ...Printed.WriteOptions.fields },
    success: PackingSlipDocument.schema,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("packing-slips.")
  .middleware(Api.RpcContext);

/** Every command and query of `ReplenishmentRules`. */
export const RuleRpcs = RpcGroup.make(
  Rpc.make("rule.create", {
    payload: ReplenishmentRule.CreateInput,
    success: ReplenishmentRule.ReplenishmentRule,
    error,
  }),
  Rpc.make("rule.get", {
    payload: { id: ReplenishmentRule.RuleId },
    success: ReplenishmentRule.ReplenishmentRule,
    error,
  }),
  Rpc.make("rule.list", {
    payload: Internal.ListRules,
    success: Api.page(ReplenishmentRule.ReplenishmentRule),
    error,
  }),
  Rpc.make("rule.update", {
    payload: { id: ReplenishmentRule.RuleId, input: ReplenishmentRule.UpdateInput, version },
    success: ReplenishmentRule.ReplenishmentRule,
    error,
  }),
  Rpc.make("rule.archive", {
    payload: { id: ReplenishmentRule.RuleId, version },
    success: ReplenishmentRule.ReplenishmentRule,
    error,
  }),
  Rpc.make("rule.restore", {
    payload: { id: ReplenishmentRule.RuleId, version },
    success: ReplenishmentRule.ReplenishmentRule,
    error,
  }),
  Rpc.make("rule.evaluate", {
    payload: ReplenishmentRule.EvaluateInput,
    success: Schema.Array(ReplenishmentRule.ReplenishmentRule),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("replenishment.")
  .middleware(Api.RpcContext);

/** Every query of `StockReports`. */
export const ReportRpcs = RpcGroup.make(
  Rpc.make("movements.query", {
    payload: Report.requestOf(StockReports.Movements),
    success: Api.page(Report.rowOf(StockReports.Movements)),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("stock-reports.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link WarehouseRpcs}. The host serves each group it uses,
 * with its handlers.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as InventoryRpc from "@thomasfosterau/effect-biz/inventory/Rpc";
 *
 * // Give it the services, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(InventoryRpc.WarehouseRpcs).pipe(
 *   Layer.provide(InventoryRpc.layerWarehouse),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * const { requests } = InventoryRpc.WarehouseRpcs;
 * console.log(requests.has("warehouses.location.move")); // true
 * ```
 */
export const layerWarehouse = WarehouseRpcs.toLayer({
  "warehouses.warehouse.create": (input) =>
    Internal.withWarehouses((warehouses) => warehouses.create(input)),
  "warehouses.warehouse.get": ({ id }) =>
    Internal.withWarehouses((warehouses) => warehouses.get(id)),
  "warehouses.warehouse.list": Internal.findWarehouses,
  "warehouses.warehouse.update": ({ id, input, version: at }) =>
    Internal.withWarehouses((warehouses) => warehouses.update(id, input, at)),
  "warehouses.warehouse.archive": ({ id, version: at }) =>
    Internal.withWarehouses((warehouses) => warehouses.archive(id, at)),
  "warehouses.warehouse.restore": ({ id, version: at }) =>
    Internal.withWarehouses((warehouses) => warehouses.restore(id, at)),
  "warehouses.location.create": (input) =>
    Internal.withLocations((locations) => locations.create(input)),
  "warehouses.location.get": ({ id }) => Internal.withLocations((locations) => locations.get(id)),
  "warehouses.location.list": Internal.findLocations,
  "warehouses.location.update": ({ id, input, version: at }) =>
    Internal.withLocations((locations) => locations.update(id, input, at)),
  "warehouses.location.move": ({ id, parentId, version: at }) =>
    Internal.withLocations((locations) => locations.move(id, parentId, at)),
  "warehouses.location.archive": ({ id, version: at }) =>
    Internal.withLocations((locations) => locations.archive(id, at)),
  "warehouses.location.restore": ({ id, version: at }) =>
    Internal.withLocations((locations) => locations.restore(id, at)),
  "warehouses.settings.get": () => Internal.withInventorySettings((settings) => settings.get),
  "warehouses.settings.configure": (input) =>
    Internal.withInventorySettings((settings) => settings.configure(input)),
});

/** The handlers of {@link StockRpcs}. */
export const layerStock = StockRpcs.toLayer({
  "inventory.stock.post": (input) => Internal.withStock((stock) => stock.post(input)),
  "inventory.stock.open": (input) => Internal.withStock((stock) => stock.open(input)),
  "inventory.stock.reverse": (input) => Internal.withStock((stock) => stock.reverse(input)),
  "inventory.stock.moves": Internal.findMoves,
  "inventory.stock.levels": Internal.findLevels,
  "inventory.stock.availability": (input) =>
    Internal.withStock((stock) => stock.availability(input)),
  "inventory.stock.as-of": (input) => Internal.withStock((stock) => stock.asOf(input)),
  "inventory.lot.register": (input) => Internal.withLots((lots) => lots.register(input)),
  "inventory.lot.get": ({ id }) => Internal.withLots((lots) => lots.get(id)),
  "inventory.lot.list": Internal.findLots,
  "inventory.lot.update": ({ id, input, version: at }) =>
    Internal.withLots((lots) => lots.update(id, input, at)),
  "inventory.lot.trace": ({ id, direction }) =>
    Internal.withLots((lots) => lots.trace(id, direction)),
  "inventory.reservation.request": (input) =>
    Internal.withReservations((reservations) => reservations.request(input)),
  "inventory.reservation.release": (input) =>
    Internal.withReservations((reservations) => reservations.release(input)),
  "inventory.reservation.allocate": (input) =>
    Internal.withReservations((reservations) => reservations.allocate(input)),
  "inventory.reservation.get": ({ id }) =>
    Internal.withReservations((reservations) => reservations.get(id)),
  "inventory.reservation.list": Internal.findReservations,
  "inventory.arrival.expect": (input) =>
    Internal.withArrivals((arrivals) => arrivals.expect(input)),
  "inventory.arrival.list": Internal.findIncoming,
});

/** The handlers of {@link ValuationRpcs}. */
export const layerValuation = ValuationRpcs.toLayer({
  "stock-valuation.valuation.set-standard": (input) =>
    Internal.withValuations((valuations) => valuations.setStandard(input)),
  "stock-valuation.valuation.land": (input) =>
    Internal.withValuations((valuations) => valuations.land(input)),
  "stock-valuation.valuation.revalue": (input) =>
    Internal.withValuations((valuations) => valuations.revalue(input)),
  "stock-valuation.valuation.report": (input) =>
    Internal.withValuations((valuations) => valuations.report(input)),
  "stock-valuation.valuation.entries": Internal.findEntries,
  "stock-valuation.valuation.costs": Internal.findCosts,
});

/** The handlers of {@link DocumentRpcs}. */
export const layerDocument = DocumentRpcs.toLayer({
  "stock-documents.receipt.create": (input) =>
    Internal.withReceipts((receipts) => receipts.create(input)),
  "stock-documents.receipt.get": ({ id }) => Internal.withReceipts((receipts) => receipts.get(id)),
  "stock-documents.receipt.list": Internal.findReceipts,
  "stock-documents.receipt.update": ({ id, input, version: at }) =>
    Internal.withReceipts((receipts) => receipts.update(id, input, at)),
  "stock-documents.receipt.post": ({ id, version: at }) =>
    Internal.withReceipts((receipts) => receipts.post(id, at)),
  "stock-documents.receipt.inspect": ({ id, input, version: at }) =>
    Internal.withReceipts((receipts) => receipts.inspect(id, input, at)),
  "stock-documents.receipt.put-away": ({ id, input, version: at }) =>
    Internal.withReceipts((receipts) => receipts.putAway(id, input, at)),
  "stock-documents.receipt.cancel": ({ id, reason, version: at }) =>
    Internal.withReceipts((receipts) => receipts.cancel(id, reason, at)),
  "stock-documents.transfer.create": (input) =>
    Internal.withTransfers((transfers) => transfers.create(input)),
  "stock-documents.transfer.get": ({ id }) =>
    Internal.withTransfers((transfers) => transfers.get(id)),
  "stock-documents.transfer.list": Internal.findTransfers,
  "stock-documents.transfer.update": ({ id, input, version: at }) =>
    Internal.withTransfers((transfers) => transfers.update(id, input, at)),
  "stock-documents.transfer.confirm": ({ id, version: at }) =>
    Internal.withTransfers((transfers) => transfers.confirm(id, at)),
  "stock-documents.transfer.ship": ({ id, version: at }) =>
    Internal.withTransfers((transfers) => transfers.ship(id, at)),
  "stock-documents.transfer.receive": ({ id, input, version: at }) =>
    Internal.withTransfers((transfers) => transfers.receive(id, input, at)),
  "stock-documents.transfer.close": ({ id, version: at }) =>
    Internal.withTransfers((transfers) => transfers.close(id, at)),
  "stock-documents.transfer.cancel": ({ id, reason, version: at }) =>
    Internal.withTransfers((transfers) => transfers.cancel(id, reason, at)),
  "stock-documents.adjustment.create": (input) =>
    Internal.withAdjustments((adjustments) => adjustments.create(input)),
  "stock-documents.adjustment.get": ({ id }) =>
    Internal.withAdjustments((adjustments) => adjustments.get(id)),
  "stock-documents.adjustment.list": Internal.findAdjustments,
  "stock-documents.adjustment.update": ({ id, input, version: at }) =>
    Internal.withAdjustments((adjustments) => adjustments.update(id, input, at)),
  "stock-documents.adjustment.submit": ({ id, comment, version: at }) =>
    Internal.withAdjustments((adjustments) => adjustments.submit(id, comment, at)),
  "stock-documents.adjustment.cancel": ({ id, version: at }) =>
    Internal.withAdjustments((adjustments) => adjustments.cancel(id, at)),
  "stock-documents.stocktake.open": (input) =>
    Internal.withStocktakes((stocktakes) => stocktakes.open(input)),
  "stock-documents.stocktake.open-due": (input) =>
    Internal.withStocktakes((stocktakes) => stocktakes.openDue(input)),
  "stock-documents.stocktake.get": ({ id }) =>
    Internal.withStocktakes((stocktakes) => stocktakes.get(id)),
  "stock-documents.stocktake.list": Internal.findStocktakes,
  "stock-documents.stocktake.count": ({ id, input, version: at }) =>
    Internal.withStocktakes((stocktakes) => stocktakes.count(id, input, at)),
  "stock-documents.stocktake.submit": ({ id, input, version: at }) =>
    Internal.withStocktakes((stocktakes) => stocktakes.submit(id, input, at)),
  "stock-documents.stocktake.cancel": ({ id, version: at }) =>
    Internal.withStocktakes((stocktakes) => stocktakes.cancel(id, at)),
});

/** The handlers of {@link ShipmentRpcs}. */
export const layerShipment = ShipmentRpcs.toLayer({
  "shipments.shipment.create": (input) =>
    Internal.withShipments((shipments) => shipments.create(input)),
  "shipments.shipment.get": ({ id }) => Internal.withShipments((shipments) => shipments.get(id)),
  "shipments.shipment.list": Internal.findShipments,
  "shipments.shipment.update": ({ id, input, version: at }) =>
    Internal.withShipments((shipments) => shipments.update(id, input, at)),
  "shipments.shipment.start": ({ id, version: at }) =>
    Internal.withShipments((shipments) => shipments.start(id, at)),
  "shipments.shipment.pick-list": ({ ids }) =>
    Internal.withShipments((shipments) => shipments.pickList(ids)),
  "shipments.shipment.pick": ({ id, input, version: at }) =>
    Internal.withShipments((shipments) => shipments.pick(id, input, at)),
  "shipments.shipment.pack": ({ id, input, version: at }) =>
    Internal.withShipments((shipments) => shipments.pack(id, input, at)),
  "shipments.shipment.quote": ({ id }) =>
    Internal.withShipments((shipments) => shipments.quote(id)),
  "shipments.shipment.book": ({ id, input, version: at }) =>
    Internal.withShipments((shipments) => shipments.book(id, input, at)),
  "shipments.shipment.ship": ({ id, input, version: at }) =>
    Internal.withShipments((shipments) => shipments.ship(id, input, at)),
  "shipments.shipment.track": ({ id }) =>
    Internal.withShipments((shipments) => shipments.track(id)),
  "shipments.shipment.deliver": ({ id, version: at }) =>
    Internal.withShipments((shipments) => shipments.deliver(id, at)),
  "shipments.shipment.cancel": ({ id, reason, version: at }) =>
    Internal.withShipments((shipments) => shipments.cancel(id, reason, at)),
  "shipments.shipment.delivery-note": ({ id }) =>
    Internal.withShipments((shipments) => shipments.deliveryNote(id)),
});

/** The handlers of {@link PackingSlipRpcs}. */
export const layerPackingSlip = PackingSlipRpcs.toLayer({
  "packing-slips.shipment.packing-slip": ({ id, ...options }) =>
    Internal.withPackingSlips((documents) => documents.get(id, options)),
});

/** The handlers of {@link RuleRpcs}. */
export const layerRule = RuleRpcs.toLayer({
  "replenishment.rule.create": (input) =>
    Internal.withReplenishmentRules((rules) => rules.create(input)),
  "replenishment.rule.get": ({ id }) => Internal.withReplenishmentRules((rules) => rules.get(id)),
  "replenishment.rule.list": Internal.findRules,
  "replenishment.rule.update": ({ id, input, version: at }) =>
    Internal.withReplenishmentRules((rules) => rules.update(id, input, at)),
  "replenishment.rule.archive": ({ id, version: at }) =>
    Internal.withReplenishmentRules((rules) => rules.archive(id, at)),
  "replenishment.rule.restore": ({ id, version: at }) =>
    Internal.withReplenishmentRules((rules) => rules.restore(id, at)),
  "replenishment.rule.evaluate": (input) =>
    Internal.withReplenishmentRules((rules) => rules.evaluate(input)),
});

/** The handlers of {@link ReportRpcs}. */
export const layerReport = ReportRpcs.toLayer({
  "stock-reports.movements.query": (request) =>
    Internal.withReports((reports) => reports.movements(request)),
});
