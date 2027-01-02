/**
 * Inventory over JSON:API, in groups by who uses them, so that a host serves
 * the parts it needs: the warehouses, the stock in them, what it is worth, the
 * documents that move it, shipments, and replenishment.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link warehouseHandlers} for an example.
 *
 * @module
 */

import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Printed from "../Document.js";
import * as JsonApi from "../JsonApi.js";
import * as Report from "../Report.js";
import type * as Adjustments from "./Adjustments.js";
import type * as Arrivals from "./Arrivals.js";
import * as Carriers from "./Carriers.js";
import * as IncomingStock from "./IncomingStock.js";
import type * as InventorySettings from "./InventorySettings.js";
import * as Location from "./Location.js";
import type * as Locations from "./Locations.js";
import * as Lot from "./Lot.js";
import * as Lots from "./Lots.js";
import { PackingSlipDocument } from "./PackingSlipDocument.js";
import type * as PackingSlipDocuments from "./PackingSlipDocuments.js";
import type * as Receipts from "./Receipts.js";
import * as ReplenishmentRule from "./ReplenishmentRule.js";
import type * as ReplenishmentRules from "./ReplenishmentRules.js";
import * as Reservation from "./Reservation.js";
import type * as Reservations from "./Reservations.js";
import * as Settings from "./Settings.js";
import * as Shipment from "./Shipment.js";
import type * as Shipments from "./Shipments.js";
import type * as Stock from "./Stock.js";
import * as StockAdjustment from "./StockAdjustment.js";
import * as StockCost from "./StockCost.js";
import * as StockLevel from "./StockLevel.js";
import * as StockMove from "./StockMove.js";
import * as StockReceipt from "./StockReceipt.js";
import * as StockRecord from "./StockRecord.js";
import * as StockReports from "./StockReports.js";
import * as StockTransfer from "./StockTransfer.js";
import * as Stocktake from "./Stocktake.js";
import type * as Stocktakes from "./Stocktakes.js";
import type * as Transfers from "./Transfers.js";
import * as ValuationEntry from "./ValuationEntry.js";
import type * as Valuations from "./Valuations.js";
import * as Warehouse from "./Warehouse.js";
import type * as Warehouses from "./Warehouses.js";
import * as Internal from "./internal/api.js";

const equality = Filter.able(["eq", "in"]);
const range = Filter.able(["gt", "gte", "lt", "lte"]);

const { fields: warehouseFields } = Warehouse.Warehouse;

const WarehouseResource = Resource.make("warehouses", {
  id: Warehouse.WarehouseId,
  attributes: {
    ...Struct.omit(warehouseFields, ["id", "audit"]),
    companyId: warehouseFields.companyId.pipe(equality),
    code: warehouseFields.code.pipe(equality),
    name: warehouseFields.name.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const warehouseOf = (each: Warehouse.Warehouse) => ({
  type: "warehouses" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: locationFields } = Location.Location;

const LocationResource = Resource.make("stock-locations", {
  id: Location.LocationId,
  attributes: {
    ...Struct.omit(locationFields, ["id", "audit"]),
    companyId: locationFields.companyId.pipe(equality),
    warehouseId: locationFields.warehouseId.pipe(equality),
    code: locationFields.code.pipe(equality),
    kind: locationFields.kind.pipe(equality),
    isPickable: locationFields.isPickable.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const locationOf = (each: Location.Location) => ({
  type: "stock-locations" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: moveFields } = StockMove.StockMove;

const MoveResource = Resource.make("stock-moves", {
  id: StockMove.MoveId,
  attributes: {
    ...Struct.omit(moveFields, ["id", "audit"]),
    companyId: moveFields.companyId.pipe(equality),
    postingId: moveFields.postingId.pipe(equality),
    kind: moveFields.kind.pipe(equality),
    variantId: moveFields.variantId.pipe(equality),
    postedAt: moveFields.postedAt.pipe(range),
  },
  meta: JsonApi.Meta,
});

const moveOf = (each: StockMove.StockMove) => ({
  type: "stock-moves" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: levelFields } = StockLevel.StockLevel;

const LevelResource = Resource.make("stock-levels", {
  id: StockLevel.LevelId,
  attributes: {
    ...Struct.omit(levelFields, ["id", "audit"]),
    companyId: levelFields.companyId.pipe(equality),
    warehouseId: levelFields.warehouseId.pipe(equality),
    locationId: levelFields.locationId.pipe(equality),
    variantId: levelFields.variantId.pipe(equality),
    isEmpty: levelFields.isEmpty.pipe(equality),
    onHand: levelFields.onHand.pipe(range),
  },
  meta: JsonApi.Meta,
});

const levelOf = (each: StockLevel.StockLevel) => ({
  type: "stock-levels" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: lotFields } = Lot.Lot;

const LotResource = Resource.make("stock-lots", {
  id: Lot.LotId,
  attributes: {
    ...Struct.omit(lotFields, ["id", "audit"]),
    companyId: lotFields.companyId.pipe(equality),
    variantId: lotFields.variantId.pipe(equality),
    kind: lotFields.kind.pipe(equality),
    code: lotFields.code.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const lotOf = (each: Lot.Lot) => ({
  type: "stock-lots" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: reservationFields } = Reservation.Reservation;

const ReservationResource = Resource.make("stock-reservations", {
  id: Reservation.ReservationId,
  attributes: {
    ...Struct.omit(reservationFields, ["id", "audit"]),
    companyId: reservationFields.companyId.pipe(equality),
    warehouseId: reservationFields.warehouseId.pipe(equality),
    variantId: reservationFields.variantId.pipe(equality),
    demand: reservationFields.demand.pipe(equality),
    documentId: reservationFields.documentId.pipe(equality),
    isShort: reservationFields.isShort.pipe(equality),
    status: reservationFields.status.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const reservationOf = (each: Reservation.Reservation) => ({
  type: "stock-reservations" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: incomingFields } = IncomingStock.IncomingStock;

const IncomingResource = Resource.make("incoming-stock", {
  id: IncomingStock.IncomingId,
  attributes: {
    ...Struct.omit(incomingFields, ["id", "audit"]),
    companyId: incomingFields.companyId.pipe(equality),
    warehouseId: incomingFields.warehouseId.pipe(equality),
    variantId: incomingFields.variantId.pipe(equality),
    supply: incomingFields.supply.pipe(equality),
    documentId: incomingFields.documentId.pipe(equality),
    status: incomingFields.status.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const incomingOf = (each: IncomingStock.IncomingStock) => ({
  type: "incoming-stock" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: costFields } = StockCost.StockCost;

const CostResource = Resource.make("stock-costs", {
  id: StockCost.CostId,
  attributes: {
    ...Struct.omit(costFields, ["id", "audit"]),
    companyId: costFields.companyId.pipe(equality),
    variantId: costFields.variantId.pipe(equality),
    method: costFields.method.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const costOf = (each: StockCost.StockCost) => ({
  type: "stock-costs" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: entryFields } = ValuationEntry.ValuationEntry;

const EntryResource = Resource.make("valuation-entries", {
  id: ValuationEntry.EntryId,
  attributes: {
    ...Struct.omit(entryFields, ["id", "audit"]),
    companyId: entryFields.companyId.pipe(equality),
    variantId: entryFields.variantId.pipe(equality),
    kind: entryFields.kind.pipe(equality),
    isProvisional: entryFields.isProvisional.pipe(equality),
    postedAt: entryFields.postedAt.pipe(range),
  },
  meta: JsonApi.Meta,
});

const entryOf = (each: ValuationEntry.ValuationEntry) => ({
  type: "valuation-entries" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: receiptFields } = StockReceipt.StockReceipt;

const ReceiptResource = Resource.make("stock-receipts", {
  id: StockReceipt.ReceiptId,
  attributes: {
    ...Struct.omit(receiptFields, ["id", "audit"]),
    companyId: receiptFields.companyId.pipe(equality),
    number: receiptFields.number.pipe(equality),
    warehouseId: receiptFields.warehouseId.pipe(equality),
    status: receiptFields.status.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const receiptOf = (each: StockReceipt.StockReceipt) => ({
  type: "stock-receipts" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: transferFields } = StockTransfer.StockTransfer;

const TransferResource = Resource.make("stock-transfers", {
  id: StockTransfer.TransferId,
  attributes: {
    ...Struct.omit(transferFields, ["id", "audit"]),
    companyId: transferFields.companyId.pipe(equality),
    number: transferFields.number.pipe(equality),
    fromWarehouseId: transferFields.fromWarehouseId.pipe(equality),
    toWarehouseId: transferFields.toWarehouseId.pipe(equality),
    status: transferFields.status.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const transferOf = (each: StockTransfer.StockTransfer) => ({
  type: "stock-transfers" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: adjustmentFields } = StockAdjustment.StockAdjustment;

const AdjustmentResource = Resource.make("stock-adjustments", {
  id: StockAdjustment.AdjustmentId,
  attributes: {
    ...Struct.omit(adjustmentFields, ["id", "audit"]),
    companyId: adjustmentFields.companyId.pipe(equality),
    number: adjustmentFields.number.pipe(equality),
    warehouseId: adjustmentFields.warehouseId.pipe(equality),
    status: adjustmentFields.status.pipe(equality),
    reason: adjustmentFields.reason.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const adjustmentOf = (each: StockAdjustment.StockAdjustment) => ({
  type: "stock-adjustments" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: stocktakeFields } = Stocktake.Stocktake;

const StocktakeResource = Resource.make("stocktakes", {
  id: Stocktake.StocktakeId,
  attributes: {
    ...Struct.omit(stocktakeFields, ["id", "audit"]),
    companyId: stocktakeFields.companyId.pipe(equality),
    number: stocktakeFields.number.pipe(equality),
    warehouseId: stocktakeFields.warehouseId.pipe(equality),
    status: stocktakeFields.status.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const stocktakeOf = (each: Stocktake.Stocktake) => ({
  type: "stocktakes" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: shipmentFields } = Shipment.Shipment;

const ShipmentResource = Resource.make("shipments", {
  id: Shipment.ShipmentId,
  attributes: {
    ...Struct.omit(shipmentFields, ["id", "audit"]),
    companyId: shipmentFields.companyId.pipe(equality),
    number: shipmentFields.number.pipe(equality),
    warehouseId: shipmentFields.warehouseId.pipe(equality),
    status: shipmentFields.status.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const shipmentOf = (each: Shipment.Shipment) => ({
  type: "shipments" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: ruleFields } = ReplenishmentRule.ReplenishmentRule;

const RuleResource = Resource.make("replenishment-rules", {
  id: ReplenishmentRule.RuleId,
  attributes: {
    ...Struct.omit(ruleFields, ["id", "audit"]),
    companyId: ruleFields.companyId.pipe(equality),
    warehouseId: ruleFields.warehouseId.pipe(equality),
    variantId: ruleFields.variantId.pipe(equality),
    route: ruleFields.route.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const ruleOf = (each: ReplenishmentRule.ReplenishmentRule) => ({
  type: "replenishment-rules" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

/**
 * What an action answers with, named so that the OpenAPI document describes it
 * once. An endpoint serves a list of responses as they are given, and would
 * annotate a single one, which gives each endpoint a copy.
 */
const responseOf = <Document extends Schema.Top>(identifier: string, document: Document) =>
  [MediaType.asJsonApi(document.annotate({ identifier }), 200)] as const;

const WarehouseDocument = responseOf("WarehouseDocument", WarehouseResource.document());
const LocationDocument = responseOf("LocationDocument", LocationResource.document());
const ReservationList = responseOf("ReservationList", ReservationResource.collection());
const IncomingList = responseOf("IncomingStockList", IncomingResource.collection());
const CostDocument = responseOf("StockCostDocument", CostResource.document());
const EntryList = responseOf("ValuationEntryList", EntryResource.collection());
const ReceiptDocument = responseOf("StockReceiptDocument", ReceiptResource.document());
const TransferDocument = responseOf("StockTransferDocument", TransferResource.document());
const AdjustmentDocument = responseOf("StockAdjustmentDocument", AdjustmentResource.document());
const StocktakeDocument = responseOf("StocktakeDocument", StocktakeResource.document());
const StocktakeList = responseOf("StocktakeList", StocktakeResource.collection());
const ShipmentDocument = responseOf("ShipmentDocument", ShipmentResource.document());
const RuleDocument = responseOf("ReplenishmentRuleDocument", RuleResource.document());
const RuleList = responseOf("ReplenishmentRuleList", RuleResource.collection());

/** The payload that updates a resource, with the version it was read at. */
const updatePayload = <const Type extends string, Id extends Schema.Top, Input extends Schema.Top>(
  type: Type,
  id: Id,
  attributes: Input,
) =>
  Schema.Struct({
    data: Schema.Struct({
      type: Schema.Literal(type),
      id,
      attributes,
      meta: JsonApi.VersionPayload.fields.meta,
    }),
  });

const { version } = JsonApi.VersionPayload.fields.meta.fields;

const { archivedState } = JsonApi.listParameters;

const warehousesQuery = JsonApiQuery.schema(WarehouseResource, {
  filter: true,
  sort: ["code", "name"],
  page: JsonApi.page,
  parameters: { archivedState },
});

const locationsQuery = JsonApiQuery.schema(LocationResource, {
  filter: true,
  sort: ["code"],
  page: JsonApi.page,
  parameters: { archivedState, parentId: Schema.optionalKey(Location.LocationId) },
});

const movesQuery = JsonApiQuery.schema(MoveResource, {
  filter: true,
  sort: ["postedAt"],
  page: JsonApi.page,
  parameters: {
    archivedState,
    lotId: Schema.optionalKey(Lot.LotId),
    locationId: Schema.optionalKey(Location.LocationId),
    sourceId: Schema.optionalKey(StockRecord.Text),
    reversesId: Schema.optionalKey(StockMove.MoveId),
  },
});

const levelsQuery = JsonApiQuery.schema(LevelResource, {
  filter: true,
  sort: ["onHand"],
  page: JsonApi.page,
  parameters: { archivedState, lotId: Schema.optionalKey(Lot.LotId) },
});

const lotsQuery = JsonApiQuery.schema(LotResource, {
  filter: true,
  sort: ["code"],
  page: JsonApi.page,
  parameters: { archivedState, expiresBy: Schema.optionalKey(CalendarDate.CalendarDate) },
});

const reservationsQuery = JsonApiQuery.schema(ReservationResource, {
  filter: true,
  sort: ["documentId"],
  page: JsonApi.page,
  parameters: { archivedState },
});

const incomingQuery = JsonApiQuery.schema(IncomingResource, {
  filter: true,
  sort: ["documentId"],
  page: JsonApi.page,
  parameters: { archivedState },
});

const costsQuery = JsonApiQuery.schema(CostResource, {
  filter: true,
  sort: ["variantId"],
  page: JsonApi.page,
  parameters: { archivedState },
});

const entriesQuery = JsonApiQuery.schema(EntryResource, {
  filter: true,
  sort: ["postedAt"],
  page: JsonApi.page,
  parameters: {
    archivedState,
    moveId: Schema.optionalKey(StockMove.MoveId),
    sourceId: Schema.optionalKey(StockRecord.Text),
  },
});

const receiptsQuery = JsonApiQuery.schema(ReceiptResource, {
  filter: true,
  sort: ["number"],
  page: JsonApi.page,
  parameters: { archivedState, originId: Schema.optionalKey(StockRecord.Text) },
});

const transfersQuery = JsonApiQuery.schema(TransferResource, {
  filter: true,
  sort: ["number"],
  page: JsonApi.page,
  parameters: { archivedState },
});

const adjustmentsQuery = JsonApiQuery.schema(AdjustmentResource, {
  filter: true,
  sort: ["number"],
  page: JsonApi.page,
  parameters: { archivedState },
});

const stocktakesQuery = JsonApiQuery.schema(StocktakeResource, {
  filter: true,
  sort: ["number"],
  page: JsonApi.page,
  parameters: { archivedState },
});

const shipmentsQuery = JsonApiQuery.schema(ShipmentResource, {
  filter: true,
  sort: ["number"],
  page: JsonApi.page,
  parameters: { archivedState, documentId: Schema.optionalKey(StockRecord.Text) },
});

const rulesQuery = JsonApiQuery.schema(RuleResource, {
  filter: true,
  sort: ["warehouseId"],
  page: JsonApi.page,
  parameters: { archivedState },
});

/** What a command is refused with. */
const ruleErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

const { fields: settingsFields } = Settings.Settings;

/** The company's settings, as a list of one, or of none before it has any. */
const SettingsResource = Resource.make("inventory-settings", {
  id: Settings.SettingsId,
  attributes: Struct.omit(settingsFields, ["id", "audit"]),
  meta: JsonApi.Meta,
});

const settingsOf = (each: Settings.Settings) => ({
  type: "inventory-settings" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const SettingsDocument = responseOf("InventorySettingsDocument", SettingsResource.document());

/** What a command that takes a code, or a place in a list of one each, is refused with. */
const uniqueErrors = [...ruleErrors, JsonApi.AlreadyExists] as const;

/** Every command and query of `Warehouses`, `Locations` and `InventorySettings`. */
export const WarehouseGroup = Group.make("warehouses")
  .add(
    Endpoint.create(WarehouseResource, {
      identifier: "warehouse.create",
      payload: JsonApi.createPayload("warehouses", Warehouse.CreateInput),
      idempotency: true,
      error: uniqueErrors,
    }),
    Endpoint.get(WarehouseResource, { identifier: "warehouse.get", error: JsonApi.NotFound }),
    Endpoint.list(WarehouseResource, {
      identifier: "warehouse.list",
      query: warehousesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(WarehouseResource, {
      identifier: "warehouse.update",
      payload: updatePayload("warehouses", Warehouse.WarehouseId, Warehouse.UpdateInput),
      error: uniqueErrors,
    }),
    Endpoint.action(WarehouseResource, "warehouse.archive", {
      path: "/warehouses/:id/archive",
      payload: JsonApi.VersionPayload,
      success: WarehouseDocument,
      error: uniqueErrors,
    }),
    Endpoint.action(WarehouseResource, "warehouse.restore", {
      path: "/warehouses/:id/restore",
      payload: JsonApi.VersionPayload,
      success: WarehouseDocument,
      error: ruleErrors,
    }),
    Endpoint.create(LocationResource, {
      identifier: "location.create",
      payload: JsonApi.createPayload("stock-locations", Location.CreateInput),
      idempotency: true,
      error: uniqueErrors,
    }),
    Endpoint.get(LocationResource, { identifier: "location.get", error: JsonApi.NotFound }),
    Endpoint.list(LocationResource, {
      identifier: "location.list",
      query: locationsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(LocationResource, {
      identifier: "location.update",
      payload: updatePayload("stock-locations", Location.LocationId, Location.UpdateInput),
      error: uniqueErrors,
    }),
    Endpoint.action(LocationResource, "location.move", {
      path: "/stock-locations/:id/move",
      payload: JsonApi.actionPayload({
        parentId: Schema.OptionFromNullOr(Location.LocationId),
        version,
      }),
      success: LocationDocument,
      error: uniqueErrors,
    }),
    Endpoint.action(LocationResource, "location.archive", {
      path: "/stock-locations/:id/archive",
      payload: JsonApi.VersionPayload,
      success: LocationDocument,
      error: uniqueErrors,
    }),
    Endpoint.action(LocationResource, "location.restore", {
      path: "/stock-locations/:id/restore",
      payload: JsonApi.VersionPayload,
      success: LocationDocument,
      error: ruleErrors,
    }),
    Endpoint.list(SettingsResource, { identifier: "settings.get" }),
    Endpoint.collectionAction(SettingsResource, "settings.configure", {
      method: "PATCH",
      path: "/inventory-settings",
      payload: JsonApi.actionPayload(Settings.ConfigureInput.fields),
      success: SettingsDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `Stock`, `Lots`, `Reservations` and `Arrivals`. */
export const StockGroup = Group.make("inventory")
  .add(
    Endpoint.collectionAction(MoveResource, "stock.post", {
      path: "/stock-moves/post",
      payload: JsonApi.actionPayload(StockMove.PostInput.fields),
      idempotency: true,
      success: JsonApi.actionPayload(StockMove.Posting.fields),
      error: ruleErrors,
    }),
    Endpoint.collectionAction(MoveResource, "stock.open", {
      path: "/stock-moves/open",
      payload: JsonApi.actionPayload(StockMove.OpenInput.fields),
      idempotency: true,
      success: JsonApi.actionPayload(StockMove.Posting.fields),
      error: ruleErrors,
    }),
    Endpoint.collectionAction(MoveResource, "stock.reverse", {
      path: "/stock-moves/reverse",
      payload: JsonApi.actionPayload(StockMove.ReverseInput.fields),
      success: JsonApi.actionPayload(StockMove.Posting.fields),
      error: ruleErrors,
    }),
    Endpoint.list(MoveResource, {
      identifier: "stock.moves",
      query: movesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.list(LevelResource, {
      identifier: "stock.levels",
      query: levelsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.collectionAction(LevelResource, "stock.availability", {
      path: "/stock-levels/availability",
      payload: JsonApi.actionPayload(StockLevel.AvailabilityInput.fields),
      success: JsonApi.actionPayload({ availability: Schema.Array(StockLevel.Availability) }),
      error: ruleErrors,
    }),
    Endpoint.collectionAction(LevelResource, "stock.as-of", {
      path: "/stock-levels/as-of",
      payload: JsonApi.actionPayload(StockLevel.AsOfInput.fields),
      success: JsonApi.actionPayload({ held: Schema.Array(StockLevel.Held) }),
      error: ruleErrors,
    }),
    Endpoint.create(LotResource, {
      identifier: "lot.register",
      payload: JsonApi.createPayload("stock-lots", Lot.RegisterInput),
      idempotency: true,
      error: uniqueErrors,
    }),
    Endpoint.get(LotResource, { identifier: "lot.get", error: JsonApi.NotFound }),
    Endpoint.list(LotResource, {
      identifier: "lot.list",
      query: lotsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(LotResource, {
      identifier: "lot.update",
      payload: updatePayload("stock-lots", Lot.LotId, Lot.UpdateInput),
      error: ruleErrors,
    }),
    Endpoint.action(LotResource, "lot.trace", {
      path: "/stock-lots/:id/trace",
      payload: JsonApi.actionPayload({ direction: Lots.Direction }),
      success: JsonApi.actionPayload(Lots.Trace.fields),
      error: [JsonApi.NotFound, JsonApi.BusinessRuleViolation],
    }),
    Endpoint.collectionAction(ReservationResource, "reservation.request", {
      path: "/stock-reservations/request",
      payload: JsonApi.actionPayload(Reservation.RequestInput.fields),
      success: ReservationList,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(ReservationResource, "reservation.release", {
      path: "/stock-reservations/release",
      payload: JsonApi.actionPayload(Reservation.ReleaseInput.fields),
      success: ReservationList,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(ReservationResource, "reservation.allocate", {
      path: "/stock-reservations/allocate",
      payload: JsonApi.actionPayload(Reservation.AllocateInput.fields),
      success: HttpApiSchema.NoContent,
      error: ruleErrors,
    }),
    Endpoint.get(ReservationResource, { identifier: "reservation.get", error: JsonApi.NotFound }),
    Endpoint.list(ReservationResource, {
      identifier: "reservation.list",
      query: reservationsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.collectionAction(IncomingResource, "arrival.expect", {
      path: "/incoming-stock/expect",
      payload: JsonApi.actionPayload(IncomingStock.ExpectInput.fields),
      success: IncomingList,
      error: ruleErrors,
    }),
    Endpoint.list(IncomingResource, {
      identifier: "arrival.list",
      query: incomingQuery,
      error: JsonApi.InvalidQuery,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `Valuations`. */
export const ValuationGroup = Group.make("stock-valuation")
  .add(
    Endpoint.collectionAction(CostResource, "valuation.set-standard", {
      path: "/stock-costs/set-standard",
      payload: JsonApi.actionPayload(StockCost.StandardInput.fields),
      success: CostDocument,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(EntryResource, "valuation.land", {
      path: "/valuation-entries/land",
      payload: JsonApi.actionPayload(StockCost.LandInput.fields),
      idempotency: true,
      success: EntryList,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(CostResource, "valuation.revalue", {
      path: "/stock-costs/revalue",
      payload: JsonApi.actionPayload(StockCost.RevalueInput.fields),
      success: JsonApi.actionPayload({ revalued: Schema.Int }),
      error: ruleErrors,
    }),
    Endpoint.collectionAction(CostResource, "valuation.report", {
      path: "/stock-costs/report",
      payload: JsonApi.actionPayload(StockCost.ReportInput.fields),
      success: JsonApi.actionPayload(StockCost.Report.fields),
      error: ruleErrors,
    }),
    Endpoint.list(EntryResource, {
      identifier: "valuation.entries",
      query: entriesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.list(CostResource, {
      identifier: "valuation.costs",
      query: costsQuery,
      error: JsonApi.InvalidQuery,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every query of `StockReports`. */
export const ReportGroup = Group.make("stock-reports")
  .add(
    Endpoint.collectionAction(MoveResource, "movements.query", {
      path: "/stock-moves/movements",
      payload: Schema.Struct({ meta: Report.requestOf(StockReports.Movements) }),
      success: Schema.Struct({ meta: Api.page(Report.rowOf(StockReports.Movements)) }),
      error: JsonApi.ValidationError,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `Receipts`, `Transfers`, `Adjustments` and `Stocktakes`. */
export const DocumentGroup = Group.make("stock-documents")
  .add(
    Endpoint.create(ReceiptResource, {
      identifier: "receipt.create",
      payload: JsonApi.createPayload("stock-receipts", StockReceipt.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(ReceiptResource, { identifier: "receipt.get", error: JsonApi.NotFound }),
    Endpoint.list(ReceiptResource, {
      identifier: "receipt.list",
      query: receiptsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(ReceiptResource, {
      identifier: "receipt.update",
      payload: updatePayload("stock-receipts", StockReceipt.ReceiptId, StockReceipt.UpdateInput),
      error: ruleErrors,
    }),
    Endpoint.action(ReceiptResource, "receipt.post", {
      path: "/stock-receipts/:id/post",
      payload: JsonApi.VersionPayload,
      success: ReceiptDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ReceiptResource, "receipt.inspect", {
      path: "/stock-receipts/:id/inspect",
      payload: JsonApi.actionPayload({ ...StockReceipt.InspectInput.fields, version }),
      success: ReceiptDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ReceiptResource, "receipt.put-away", {
      path: "/stock-receipts/:id/put-away",
      payload: JsonApi.actionPayload({ ...StockReceipt.PutAwayInput.fields, version }),
      success: ReceiptDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ReceiptResource, "receipt.cancel", {
      path: "/stock-receipts/:id/cancel",
      payload: JsonApi.actionPayload({ reason: Schema.optionalKey(StockRecord.Text), version }),
      success: ReceiptDocument,
      error: ruleErrors,
    }),
    Endpoint.create(TransferResource, {
      identifier: "transfer.create",
      payload: JsonApi.createPayload("stock-transfers", StockTransfer.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(TransferResource, { identifier: "transfer.get", error: JsonApi.NotFound }),
    Endpoint.list(TransferResource, {
      identifier: "transfer.list",
      query: transfersQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(TransferResource, {
      identifier: "transfer.update",
      payload: updatePayload(
        "stock-transfers",
        StockTransfer.TransferId,
        StockTransfer.UpdateInput,
      ),
      error: ruleErrors,
    }),
    Endpoint.action(TransferResource, "transfer.confirm", {
      path: "/stock-transfers/:id/confirm",
      payload: JsonApi.VersionPayload,
      success: TransferDocument,
      error: ruleErrors,
    }),
    Endpoint.action(TransferResource, "transfer.ship", {
      path: "/stock-transfers/:id/ship",
      payload: JsonApi.VersionPayload,
      success: TransferDocument,
      error: ruleErrors,
    }),
    Endpoint.action(TransferResource, "transfer.receive", {
      path: "/stock-transfers/:id/receive",
      payload: JsonApi.actionPayload({ ...StockTransfer.ReceiveInput.fields, version }),
      success: TransferDocument,
      error: ruleErrors,
    }),
    Endpoint.action(TransferResource, "transfer.close", {
      path: "/stock-transfers/:id/close",
      payload: JsonApi.VersionPayload,
      success: TransferDocument,
      error: ruleErrors,
    }),
    Endpoint.action(TransferResource, "transfer.cancel", {
      path: "/stock-transfers/:id/cancel",
      payload: JsonApi.actionPayload({ reason: Schema.optionalKey(StockRecord.Text), version }),
      success: TransferDocument,
      error: ruleErrors,
    }),
    Endpoint.create(AdjustmentResource, {
      identifier: "adjustment.create",
      payload: JsonApi.createPayload("stock-adjustments", StockAdjustment.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(AdjustmentResource, { identifier: "adjustment.get", error: JsonApi.NotFound }),
    Endpoint.list(AdjustmentResource, {
      identifier: "adjustment.list",
      query: adjustmentsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(AdjustmentResource, {
      identifier: "adjustment.update",
      payload: updatePayload(
        "stock-adjustments",
        StockAdjustment.AdjustmentId,
        StockAdjustment.UpdateInput,
      ),
      error: ruleErrors,
    }),
    Endpoint.action(AdjustmentResource, "adjustment.submit", {
      path: "/stock-adjustments/:id/submit",
      payload: JsonApi.actionPayload({ comment: Schema.optionalKey(StockRecord.Text), version }),
      success: AdjustmentDocument,
      error: ruleErrors,
    }),
    Endpoint.action(AdjustmentResource, "adjustment.cancel", {
      path: "/stock-adjustments/:id/cancel",
      payload: JsonApi.VersionPayload,
      success: AdjustmentDocument,
      error: ruleErrors,
    }),
    Endpoint.create(StocktakeResource, {
      identifier: "stocktake.open",
      payload: JsonApi.createPayload("stocktakes", Stocktake.OpenInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(StocktakeResource, "stocktake.open-due", {
      path: "/stocktakes/open-due",
      payload: JsonApi.actionPayload(Stocktake.CycleInput.fields),
      success: StocktakeList,
      error: ruleErrors,
    }),
    Endpoint.get(StocktakeResource, { identifier: "stocktake.get", error: JsonApi.NotFound }),
    Endpoint.list(StocktakeResource, {
      identifier: "stocktake.list",
      query: stocktakesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.action(StocktakeResource, "stocktake.count", {
      path: "/stocktakes/:id/count",
      payload: JsonApi.actionPayload({ ...Stocktake.CountInput.fields, version }),
      success: StocktakeDocument,
      error: ruleErrors,
    }),
    Endpoint.action(StocktakeResource, "stocktake.submit", {
      path: "/stocktakes/:id/submit",
      payload: JsonApi.actionPayload({ ...Internal.submission, version }),
      success: StocktakeDocument,
      error: ruleErrors,
    }),
    Endpoint.action(StocktakeResource, "stocktake.cancel", {
      path: "/stocktakes/:id/cancel",
      payload: JsonApi.VersionPayload,
      success: StocktakeDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `Shipments`. */
export const ShipmentGroup = Group.make("shipments")
  .add(
    Endpoint.create(ShipmentResource, {
      identifier: "shipment.create",
      payload: JsonApi.createPayload("shipments", Shipment.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(ShipmentResource, { identifier: "shipment.get", error: JsonApi.NotFound }),
    Endpoint.list(ShipmentResource, {
      identifier: "shipment.list",
      query: shipmentsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(ShipmentResource, {
      identifier: "shipment.update",
      payload: updatePayload("shipments", Shipment.ShipmentId, Shipment.UpdateInput),
      error: ruleErrors,
    }),
    Endpoint.action(ShipmentResource, "shipment.start", {
      path: "/shipments/:id/start",
      payload: JsonApi.VersionPayload,
      success: ShipmentDocument,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(ShipmentResource, "shipment.pick-list", {
      path: "/shipments/pick-list",
      payload: JsonApi.actionPayload({ ids: Schema.NonEmptyArray(Shipment.ShipmentId) }),
      success: JsonApi.actionPayload(Shipment.PickList.fields),
      error: ruleErrors,
    }),
    Endpoint.action(ShipmentResource, "shipment.pick", {
      path: "/shipments/:id/pick",
      payload: JsonApi.actionPayload({ ...Shipment.PickInput.fields, version }),
      success: ShipmentDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ShipmentResource, "shipment.pack", {
      path: "/shipments/:id/pack",
      payload: JsonApi.actionPayload({ ...Shipment.PackInput.fields, version }),
      success: ShipmentDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ShipmentResource, "shipment.quote", {
      path: "/shipments/:id/quote",
      success: JsonApi.actionPayload({ quotes: Schema.Array(Carriers.Quote) }),
      error: [JsonApi.NotFound, JsonApi.BusinessRuleViolation],
    }),
    Endpoint.action(ShipmentResource, "shipment.book", {
      path: "/shipments/:id/book",
      payload: JsonApi.actionPayload({ ...Shipment.BookInput.fields, version }),
      success: ShipmentDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ShipmentResource, "shipment.ship", {
      path: "/shipments/:id/ship",
      payload: JsonApi.actionPayload({ ...Shipment.ShipInput.fields, version }),
      success: ShipmentDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ShipmentResource, "shipment.track", {
      path: "/shipments/:id/track",
      success: JsonApi.actionPayload(Carriers.Tracking.fields),
      error: [JsonApi.NotFound, JsonApi.BusinessRuleViolation],
    }),
    Endpoint.action(ShipmentResource, "shipment.deliver", {
      path: "/shipments/:id/deliver",
      payload: JsonApi.VersionPayload,
      success: ShipmentDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ShipmentResource, "shipment.cancel", {
      path: "/shipments/:id/cancel",
      payload: JsonApi.actionPayload({ reason: Schema.optionalKey(StockRecord.Text), version }),
      success: ShipmentDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ShipmentResource, "shipment.delivery-note", {
      path: "/shipments/:id/delivery-note",
      success: JsonApi.actionPayload(Shipment.DeliveryNote.fields),
      error: [JsonApi.NotFound, JsonApi.BusinessRuleViolation],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** The query of `PackingSlipDocuments`. */
export const PackingSlipGroup = Group.make("packing-slips")
  .add(
    Endpoint.action(ShipmentResource, "shipment.packing-slip", {
      path: "/shipments/:id/packing-slip",
      payload: JsonApi.actionPayload(Printed.WriteOptions.fields),
      success: JsonApi.actionPayload(PackingSlipDocument.schema.fields),
      error: [JsonApi.NotFound, JsonApi.BusinessRuleViolation, JsonApi.ValidationError],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `ReplenishmentRules`. */
export const RuleGroup = Group.make("replenishment")
  .add(
    Endpoint.create(RuleResource, {
      identifier: "rule.create",
      payload: JsonApi.createPayload("replenishment-rules", ReplenishmentRule.CreateInput),
      idempotency: true,
      error: uniqueErrors,
    }),
    Endpoint.get(RuleResource, { identifier: "rule.get", error: JsonApi.NotFound }),
    Endpoint.list(RuleResource, {
      identifier: "rule.list",
      query: rulesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(RuleResource, {
      identifier: "rule.update",
      payload: updatePayload(
        "replenishment-rules",
        ReplenishmentRule.RuleId,
        ReplenishmentRule.UpdateInput,
      ),
      error: uniqueErrors,
    }),
    Endpoint.action(RuleResource, "rule.archive", {
      path: "/replenishment-rules/:id/archive",
      payload: JsonApi.VersionPayload,
      success: RuleDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RuleResource, "rule.restore", {
      path: "/replenishment-rules/:id/restore",
      payload: JsonApi.VersionPayload,
      success: RuleDocument,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(RuleResource, "rule.evaluate", {
      path: "/replenishment-rules/evaluate",
      payload: JsonApi.actionPayload(ReplenishmentRule.EvaluateInput.fields),
      success: RuleList,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const warehouseDocument = Effect.map((each: Warehouse.Warehouse) =>
  Handlers.data(warehouseOf(each)),
);
const locationDocument = Effect.map((each: Location.Location) => Handlers.data(locationOf(each)));
const lotDocument = Effect.map((each: Lot.Lot) => Handlers.data(lotOf(each)));
const reservationDocument = Effect.map((each: Reservation.Reservation) =>
  Handlers.data(reservationOf(each)),
);
const reservationList = Effect.map((all: ReadonlyArray<Reservation.Reservation>) =>
  Handlers.collection(Array.map(all, reservationOf)),
);
const incomingList = Effect.map((all: ReadonlyArray<IncomingStock.IncomingStock>) =>
  Handlers.collection(Array.map(all, incomingOf)),
);
const costDocument = Effect.map((each: StockCost.StockCost) => Handlers.data(costOf(each)));
const entryList = Effect.map((all: ReadonlyArray<ValuationEntry.ValuationEntry>) =>
  Handlers.collection(Array.map(all, entryOf)),
);
const receiptDocument = Effect.map((each: StockReceipt.StockReceipt) =>
  Handlers.data(receiptOf(each)),
);
const transferDocument = Effect.map((each: StockTransfer.StockTransfer) =>
  Handlers.data(transferOf(each)),
);
const adjustmentDocument = Effect.map((each: StockAdjustment.StockAdjustment) =>
  Handlers.data(adjustmentOf(each)),
);
const stocktakeDocument = Effect.map((each: Stocktake.Stocktake) =>
  Handlers.data(stocktakeOf(each)),
);
const stocktakeList = Effect.map((all: ReadonlyArray<Stocktake.Stocktake>) =>
  Handlers.collection(Array.map(all, stocktakeOf)),
);
const shipmentDocument = Effect.map((each: Shipment.Shipment) => Handlers.data(shipmentOf(each)));
const ruleDocument = Effect.map((each: ReplenishmentRule.ReplenishmentRule) =>
  Handlers.data(ruleOf(each)),
);
const ruleList = Effect.map((all: ReadonlyArray<ReplenishmentRule.ReplenishmentRule>) =>
  Handlers.collection(Array.map(all, ruleOf)),
);

/**
 * The handlers of {@link WarehouseGroup}. The host implements the group in its
 * own API with them, as it does each group here with its own.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as InventoryHttpApi from "@thomasfosterau/effect-biz/inventory/HttpApi";
 *
 * // The host's API: its other groups, then the parts of inventory it uses.
 * const HostApi = HttpApi.make("host")
 *   .add(InventoryHttpApi.WarehouseGroup)
 *   .add(InventoryHttpApi.StockGroup);
 *
 * // Give them the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const WarehousesLive = HttpApiBuilder.group(HostApi, "warehouses", (handlers) =>
 *   handlers.handleAll(InventoryHttpApi.warehouseHandlers),
 * );
 * export const StockLive = HttpApiBuilder.group(HostApi, "inventory", (handlers) =>
 *   handlers.handleAll(InventoryHttpApi.stockHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/stock-locations/{id}/move"]?.post?.operationId); // "warehouses.location.move"
 * ```
 */
export const warehouseHandlers: JsonApi.HandlersOf<
  typeof WarehouseGroup,
  | Warehouses.Warehouses
  | Locations.Locations
  | InventorySettings.InventorySettings
  | Api.CallerServices
> = {
  "warehouse.create": ({ payload }) =>
    Internal.withWarehouses((warehouses) => warehouses.create(payload.data.attributes)).pipe(
      warehouseDocument,
    ),
  "warehouse.get": ({ params }) =>
    Internal.withWarehouses((warehouses) => warehouses.get(params.id)).pipe(warehouseDocument),
  "warehouse.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListWarehouses, query);
      const page = yield* Internal.findWarehouses(request);

      return JsonApi.collectionOf(
        page,
        warehouseOf,
        "/warehouses",
        JsonApiQuery.canonicalPairs(warehousesQuery)(query),
      );
    }),
  "warehouse.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withWarehouses((warehouses) =>
        warehouses.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(warehouseDocument),
  "warehouse.archive": ({ params, payload: { meta } }) =>
    Internal.withWarehouses((warehouses) => warehouses.archive(params.id, meta.version)).pipe(
      warehouseDocument,
    ),
  "warehouse.restore": ({ params, payload: { meta } }) =>
    Internal.withWarehouses((warehouses) => warehouses.restore(params.id, meta.version)).pipe(
      warehouseDocument,
    ),
  "location.create": ({ payload }) =>
    Internal.withLocations((locations) => locations.create(payload.data.attributes)).pipe(
      locationDocument,
    ),
  "location.get": ({ params }) =>
    Internal.withLocations((locations) => locations.get(params.id)).pipe(locationDocument),
  "location.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListLocations, query);
      const page = yield* Internal.findLocations({
        ...request,
        holding: { ...(query.parentId !== undefined && { parentIds: [query.parentId] }) },
      });

      return JsonApi.collectionOf(
        page,
        locationOf,
        "/stock-locations",
        JsonApiQuery.canonicalPairs(locationsQuery)(query),
      );
    }),
  "location.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withLocations((locations) =>
        locations.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(locationDocument),
  "location.move": ({ params, payload: { meta } }) =>
    Internal.withLocations((locations) =>
      locations.move(params.id, meta.parentId, meta.version),
    ).pipe(locationDocument),
  "location.archive": ({ params, payload: { meta } }) =>
    Internal.withLocations((locations) => locations.archive(params.id, meta.version)).pipe(
      locationDocument,
    ),
  "location.restore": ({ params, payload: { meta } }) =>
    Internal.withLocations((locations) => locations.restore(params.id, meta.version)).pipe(
      locationDocument,
    ),
  "settings.get": () =>
    Internal.withInventorySettings((settings) => settings.get).pipe(
      Effect.map((settings) =>
        Handlers.collection(Array.map(Option.toArray(settings), settingsOf)),
      ),
    ),
  "settings.configure": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withInventorySettings((settings) => settings.configure(meta)),
      (settings) => Handlers.data(settingsOf(settings)),
    ),
};

/** The handlers of {@link StockGroup}. */
export const stockHandlers: JsonApi.HandlersOf<
  typeof StockGroup,
  Stock.Stock | Lots.Lots | Reservations.Reservations | Arrivals.Arrivals | Api.CallerServices
> = {
  "stock.post": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withStock((stock) => stock.post(meta)),
      (answer) => ({ meta: answer }),
    ),
  "stock.open": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withStock((stock) => stock.open(meta)),
      (answer) => ({ meta: answer }),
    ),
  "stock.reverse": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withStock((stock) => stock.reverse(meta)),
      (answer) => ({ meta: answer }),
    ),
  "stock.moves": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListMoves, query);
      const page = yield* Internal.findMoves({
        ...request,
        holding: {
          ...(query.lotId !== undefined && { lotIds: [query.lotId] }),
          ...(query.locationId !== undefined && { locationIds: [query.locationId] }),
          ...(query.sourceId !== undefined && { sourceIds: [query.sourceId] }),
          ...(query.reversesId !== undefined && { reversesIds: [query.reversesId] }),
        },
      });

      return JsonApi.collectionOf(
        page,
        moveOf,
        "/stock-moves",
        JsonApiQuery.canonicalPairs(movesQuery)(query),
      );
    }),
  "stock.levels": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListLevels, query);
      const page = yield* Internal.findLevels({
        ...request,
        holding: { ...(query.lotId !== undefined && { lotIds: [query.lotId] }) },
      });

      return JsonApi.collectionOf(
        page,
        levelOf,
        "/stock-levels",
        JsonApiQuery.canonicalPairs(levelsQuery)(query),
      );
    }),
  "stock.availability": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withStock((stock) => stock.availability(meta)),
      (availability) => ({ meta: { availability } }),
    ),
  "stock.as-of": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withStock((stock) => stock.asOf(meta)),
      (held) => ({ meta: { held } }),
    ),
  "lot.register": ({ payload }) =>
    Internal.withLots((lots) => lots.register(payload.data.attributes)).pipe(lotDocument),
  "lot.get": ({ params }) => Internal.withLots((lots) => lots.get(params.id)).pipe(lotDocument),
  "lot.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListLots, query);
      const page = yield* Internal.findLots({
        ...request,
        holding: { ...(query.expiresBy !== undefined && { expiresBy: query.expiresBy }) },
      });

      return JsonApi.collectionOf(
        page,
        lotOf,
        "/stock-lots",
        JsonApiQuery.canonicalPairs(lotsQuery)(query),
      );
    }),
  "lot.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withLots((lots) => lots.update(params.id, data.attributes, data.meta.version)),
    ).pipe(lotDocument),
  "lot.trace": ({ params, payload: { meta } }) =>
    Effect.map(
      Internal.withLots((lots) => lots.trace(params.id, meta.direction)),
      (answer) => ({ meta: answer }),
    ),
  "reservation.request": ({ payload: { meta } }) =>
    Internal.withReservations((reservations) => reservations.request(meta)).pipe(reservationList),
  "reservation.release": ({ payload: { meta } }) =>
    Internal.withReservations((reservations) => reservations.release(meta)).pipe(reservationList),
  "reservation.allocate": ({ payload: { meta } }) =>
    Internal.withReservations((reservations) => reservations.allocate(meta)),
  "reservation.get": ({ params }) =>
    Internal.withReservations((reservations) => reservations.get(params.id)).pipe(
      reservationDocument,
    ),
  "reservation.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListReservations, query);
      const page = yield* Internal.findReservations(request);

      return JsonApi.collectionOf(
        page,
        reservationOf,
        "/stock-reservations",
        JsonApiQuery.canonicalPairs(reservationsQuery)(query),
      );
    }),
  "arrival.expect": ({ payload: { meta } }) =>
    Internal.withArrivals((arrivals) => arrivals.expect(meta)).pipe(incomingList),
  "arrival.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListIncoming, query);
      const page = yield* Internal.findIncoming(request);

      return JsonApi.collectionOf(
        page,
        incomingOf,
        "/incoming-stock",
        JsonApiQuery.canonicalPairs(incomingQuery)(query),
      );
    }),
};

/** The handlers of {@link ValuationGroup}. */
export const valuationHandlers: JsonApi.HandlersOf<
  typeof ValuationGroup,
  Valuations.Valuations | Api.CallerServices
> = {
  "valuation.set-standard": ({ payload: { meta } }) =>
    Internal.withValuations((valuations) => valuations.setStandard(meta)).pipe(costDocument),
  "valuation.land": ({ payload: { meta } }) =>
    Internal.withValuations((valuations) => valuations.land(meta)).pipe(entryList),
  "valuation.revalue": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withValuations((valuations) => valuations.revalue(meta)),
      (revalued) => ({ meta: { revalued } }),
    ),
  "valuation.report": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withValuations((valuations) => valuations.report(meta)),
      (answer) => ({ meta: answer }),
    ),
  "valuation.entries": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListEntries, query);
      const page = yield* Internal.findEntries({
        ...request,
        holding: {
          ...(query.moveId !== undefined && { moveIds: [query.moveId] }),
          ...(query.sourceId !== undefined && { sourceIds: [query.sourceId] }),
        },
      });

      return JsonApi.collectionOf(
        page,
        entryOf,
        "/valuation-entries",
        JsonApiQuery.canonicalPairs(entriesQuery)(query),
      );
    }),
  "valuation.costs": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListCosts, query);
      const page = yield* Internal.findCosts(request);

      return JsonApi.collectionOf(
        page,
        costOf,
        "/stock-costs",
        JsonApiQuery.canonicalPairs(costsQuery)(query),
      );
    }),
};

/** The handlers of {@link ReportGroup}. */
export const reportHandlers: JsonApi.HandlersOf<
  typeof ReportGroup,
  StockReports.StockReports | Api.CallerServices
> = {
  "movements.query": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withReports((reports) => reports.movements(meta)),
      (answer) => ({ meta: answer }),
    ),
};

/** The handlers of {@link DocumentGroup}. */
export const documentHandlers: JsonApi.HandlersOf<
  typeof DocumentGroup,
  | Receipts.Receipts
  | Transfers.Transfers
  | Adjustments.Adjustments
  | Stocktakes.Stocktakes
  | Api.CallerServices
> = {
  "receipt.create": ({ payload }) =>
    Internal.withReceipts((receipts) => receipts.create(payload.data.attributes)).pipe(
      receiptDocument,
    ),
  "receipt.get": ({ params }) =>
    Internal.withReceipts((receipts) => receipts.get(params.id)).pipe(receiptDocument),
  "receipt.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListReceipts, query);
      const page = yield* Internal.findReceipts({
        ...request,
        holding: { ...(query.originId !== undefined && { originIds: [query.originId] }) },
      });

      return JsonApi.collectionOf(
        page,
        receiptOf,
        "/stock-receipts",
        JsonApiQuery.canonicalPairs(receiptsQuery)(query),
      );
    }),
  "receipt.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withReceipts((receipts) =>
        receipts.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(receiptDocument),
  "receipt.post": ({ params, payload: { meta } }) =>
    Internal.withReceipts((receipts) => receipts.post(params.id, meta.version)).pipe(
      receiptDocument,
    ),
  "receipt.inspect": ({ params, payload: { meta } }) =>
    Internal.withReceipts((receipts) =>
      receipts.inspect(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(receiptDocument),
  "receipt.put-away": ({ params, payload: { meta } }) =>
    Internal.withReceipts((receipts) =>
      receipts.putAway(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(receiptDocument),
  "receipt.cancel": ({ params, payload: { meta } }) =>
    Internal.withReceipts((receipts) => receipts.cancel(params.id, meta.reason, meta.version)).pipe(
      receiptDocument,
    ),
  "transfer.create": ({ payload }) =>
    Internal.withTransfers((transfers) => transfers.create(payload.data.attributes)).pipe(
      transferDocument,
    ),
  "transfer.get": ({ params }) =>
    Internal.withTransfers((transfers) => transfers.get(params.id)).pipe(transferDocument),
  "transfer.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListTransfers, query);
      const page = yield* Internal.findTransfers(request);

      return JsonApi.collectionOf(
        page,
        transferOf,
        "/stock-transfers",
        JsonApiQuery.canonicalPairs(transfersQuery)(query),
      );
    }),
  "transfer.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withTransfers((transfers) =>
        transfers.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(transferDocument),
  "transfer.confirm": ({ params, payload: { meta } }) =>
    Internal.withTransfers((transfers) => transfers.confirm(params.id, meta.version)).pipe(
      transferDocument,
    ),
  "transfer.ship": ({ params, payload: { meta } }) =>
    Internal.withTransfers((transfers) => transfers.ship(params.id, meta.version)).pipe(
      transferDocument,
    ),
  "transfer.receive": ({ params, payload: { meta } }) =>
    Internal.withTransfers((transfers) =>
      transfers.receive(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(transferDocument),
  "transfer.close": ({ params, payload: { meta } }) =>
    Internal.withTransfers((transfers) => transfers.close(params.id, meta.version)).pipe(
      transferDocument,
    ),
  "transfer.cancel": ({ params, payload: { meta } }) =>
    Internal.withTransfers((transfers) =>
      transfers.cancel(params.id, meta.reason, meta.version),
    ).pipe(transferDocument),
  "adjustment.create": ({ payload }) =>
    Internal.withAdjustments((adjustments) => adjustments.create(payload.data.attributes)).pipe(
      adjustmentDocument,
    ),
  "adjustment.get": ({ params }) =>
    Internal.withAdjustments((adjustments) => adjustments.get(params.id)).pipe(adjustmentDocument),
  "adjustment.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListAdjustments, query);
      const page = yield* Internal.findAdjustments(request);

      return JsonApi.collectionOf(
        page,
        adjustmentOf,
        "/stock-adjustments",
        JsonApiQuery.canonicalPairs(adjustmentsQuery)(query),
      );
    }),
  "adjustment.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withAdjustments((adjustments) =>
        adjustments.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(adjustmentDocument),
  "adjustment.submit": ({ params, payload: { meta } }) =>
    Internal.withAdjustments((adjustments) =>
      adjustments.submit(params.id, meta.comment, meta.version),
    ).pipe(adjustmentDocument),
  "adjustment.cancel": ({ params, payload: { meta } }) =>
    Internal.withAdjustments((adjustments) => adjustments.cancel(params.id, meta.version)).pipe(
      adjustmentDocument,
    ),
  "stocktake.open": ({ payload }) =>
    Internal.withStocktakes((stocktakes) => stocktakes.open(payload.data.attributes)).pipe(
      stocktakeDocument,
    ),
  "stocktake.open-due": ({ payload: { meta } }) =>
    Internal.withStocktakes((stocktakes) => stocktakes.openDue(meta)).pipe(
      Effect.map(Option.toArray),
      stocktakeList,
    ),
  "stocktake.get": ({ params }) =>
    Internal.withStocktakes((stocktakes) => stocktakes.get(params.id)).pipe(stocktakeDocument),
  "stocktake.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListStocktakes, query);
      const page = yield* Internal.findStocktakes(request);

      return JsonApi.collectionOf(
        page,
        stocktakeOf,
        "/stocktakes",
        JsonApiQuery.canonicalPairs(stocktakesQuery)(query),
      );
    }),
  "stocktake.count": ({ params, payload: { meta } }) =>
    Internal.withStocktakes((stocktakes) =>
      stocktakes.count(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(stocktakeDocument),
  "stocktake.submit": ({ params, payload: { meta } }) =>
    Internal.withStocktakes((stocktakes) =>
      stocktakes.submit(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(stocktakeDocument),
  "stocktake.cancel": ({ params, payload: { meta } }) =>
    Internal.withStocktakes((stocktakes) => stocktakes.cancel(params.id, meta.version)).pipe(
      stocktakeDocument,
    ),
};

/** The handlers of {@link ShipmentGroup}. */
export const shipmentHandlers: JsonApi.HandlersOf<
  typeof ShipmentGroup,
  Shipments.Shipments | Api.CallerServices
> = {
  "shipment.create": ({ payload }) =>
    Internal.withShipments((shipments) => shipments.create(payload.data.attributes)).pipe(
      shipmentDocument,
    ),
  "shipment.get": ({ params }) =>
    Internal.withShipments((shipments) => shipments.get(params.id)).pipe(shipmentDocument),
  "shipment.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListShipments, query);
      const page = yield* Internal.findShipments({
        ...request,
        holding: { ...(query.documentId !== undefined && { documentIds: [query.documentId] }) },
      });

      return JsonApi.collectionOf(
        page,
        shipmentOf,
        "/shipments",
        JsonApiQuery.canonicalPairs(shipmentsQuery)(query),
      );
    }),
  "shipment.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withShipments((shipments) =>
        shipments.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(shipmentDocument),
  "shipment.start": ({ params, payload: { meta } }) =>
    Internal.withShipments((shipments) => shipments.start(params.id, meta.version)).pipe(
      shipmentDocument,
    ),
  "shipment.pick-list": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withShipments((shipments) => shipments.pickList(meta.ids)),
      (list) => ({ meta: list }),
    ),
  "shipment.pick": ({ params, payload: { meta } }) =>
    Internal.withShipments((shipments) =>
      shipments.pick(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(shipmentDocument),
  "shipment.pack": ({ params, payload: { meta } }) =>
    Internal.withShipments((shipments) =>
      shipments.pack(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(shipmentDocument),
  "shipment.quote": ({ params }) =>
    Effect.map(
      Internal.withShipments((shipments) => shipments.quote(params.id)),
      (quotes) => ({ meta: { quotes } }),
    ),
  "shipment.book": ({ params, payload: { meta } }) =>
    Internal.withShipments((shipments) =>
      shipments.book(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(shipmentDocument),
  "shipment.ship": ({ params, payload: { meta } }) =>
    Internal.withShipments((shipments) =>
      shipments.ship(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(shipmentDocument),
  "shipment.track": ({ params }) =>
    Effect.map(
      Internal.withShipments((shipments) => shipments.track(params.id)),
      (answer) => ({ meta: answer }),
    ),
  "shipment.deliver": ({ params, payload: { meta } }) =>
    Internal.withShipments((shipments) => shipments.deliver(params.id, meta.version)).pipe(
      shipmentDocument,
    ),
  "shipment.cancel": ({ params, payload: { meta } }) =>
    Internal.withShipments((shipments) =>
      shipments.cancel(params.id, meta.reason, meta.version),
    ).pipe(shipmentDocument),
  "shipment.delivery-note": ({ params }) =>
    Effect.map(
      Internal.withShipments((shipments) => shipments.deliveryNote(params.id)),
      (answer) => ({ meta: answer }),
    ),
};

/** The handlers of {@link PackingSlipGroup}. */
export const packingSlipHandlers: JsonApi.HandlersOf<
  typeof PackingSlipGroup,
  PackingSlipDocuments.PackingSlipDocuments | Api.CallerServices
> = {
  "shipment.packing-slip": ({ params, payload }) =>
    Effect.map(
      Internal.withPackingSlips((documents) => documents.get(params.id, payload.meta)),
      (meta) => ({ meta }),
    ),
};

/** The handlers of {@link RuleGroup}. */
export const ruleHandlers: JsonApi.HandlersOf<
  typeof RuleGroup,
  ReplenishmentRules.ReplenishmentRules | Api.CallerServices
> = {
  "rule.create": ({ payload }) =>
    Internal.withReplenishmentRules((rules) => rules.create(payload.data.attributes)).pipe(
      ruleDocument,
    ),
  "rule.get": ({ params }) =>
    Internal.withReplenishmentRules((rules) => rules.get(params.id)).pipe(ruleDocument),
  "rule.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListRules, query);
      const page = yield* Internal.findRules(request);

      return JsonApi.collectionOf(
        page,
        ruleOf,
        "/replenishment-rules",
        JsonApiQuery.canonicalPairs(rulesQuery)(query),
      );
    }),
  "rule.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withReplenishmentRules((rules) =>
        rules.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(ruleDocument),
  "rule.archive": ({ params, payload: { meta } }) =>
    Internal.withReplenishmentRules((rules) => rules.archive(params.id, meta.version)).pipe(
      ruleDocument,
    ),
  "rule.restore": ({ params, payload: { meta } }) =>
    Internal.withReplenishmentRules((rules) => rules.restore(params.id, meta.version)).pipe(
      ruleDocument,
    ),
  "rule.evaluate": ({ payload: { meta } }) =>
    Internal.withReplenishmentRules((rules) => rules.evaluate(meta)).pipe(ruleList),
};
