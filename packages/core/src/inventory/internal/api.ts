/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * call of a service as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as CalendarDate from "../../CalendarDate.js";
import * as Adjustments from "../Adjustments.js";
import * as Arrivals from "../Arrivals.js";
import * as IncomingStock from "../IncomingStock.js";
import * as InventorySettings from "../InventorySettings.js";
import * as Location from "../Location.js";
import * as Locations from "../Locations.js";
import * as Lot from "../Lot.js";
import * as Lots from "../Lots.js";
import * as PackingSlipDocuments from "../PackingSlipDocuments.js";
import * as Receipts from "../Receipts.js";
import * as ReplenishmentRule from "../ReplenishmentRule.js";
import * as ReplenishmentRules from "../ReplenishmentRules.js";
import * as Reservation from "../Reservation.js";
import * as Reservations from "../Reservations.js";
import * as Shipment from "../Shipment.js";
import * as Shipments from "../Shipments.js";
import * as Stock from "../Stock.js";
import * as StockAdjustment from "../StockAdjustment.js";
import * as StockCost from "../StockCost.js";
import * as StockLevel from "../StockLevel.js";
import * as StockMove from "../StockMove.js";
import * as StockReceipt from "../StockReceipt.js";
import * as StockRecord from "../StockRecord.js";
import * as StockReports from "../StockReports.js";
import * as StockTransfer from "../StockTransfer.js";
import * as Stocktake from "../Stocktake.js";
import * as Stocktakes from "../Stocktakes.js";
import * as Transfers from "../Transfers.js";
import * as ValuationEntry from "../ValuationEntry.js";
import * as Valuations from "../Valuations.js";
import * as Warehouse from "../Warehouse.js";
import * as Warehouses from "../Warehouses.js";

const { fields: warehouseFields } = Warehouse.Warehouse;

/** What a list of warehouses may be filtered and sorted by. */
export const ListWarehouses = Api.listRequest({
  filter: {
    companyId: warehouseFields.companyId,
    code: warehouseFields.code,
    name: warehouseFields.name,
  },
  range: {},
  sort: ["code", "name"],
});

const { fields: locationFields } = Location.Location;

/** What a list of locations may be filtered and sorted by. */
export const ListLocations = Api.listRequest({
  filter: {
    companyId: locationFields.companyId,
    warehouseId: locationFields.warehouseId,
    code: locationFields.code,
    kind: locationFields.kind,
    isPickable: locationFields.isPickable,
  },
  range: {},
  sort: ["code"],
});

/** A list of locations, with every condition a caller can write down. */
export const SearchLocations = Schema.Struct({
  ...ListLocations.fields,
  holding: Schema.optionalKey(
    Schema.Struct({ parentIds: Schema.optionalKey(Schema.Array(Location.LocationId)) }),
  ),
});
/** A list of locations, as asked for. */
export type SearchLocations = typeof SearchLocations.Type;

const { fields: moveFields } = StockMove.StockMove;

/** What a list of moves may be filtered and sorted by. */
export const ListMoves = Api.listRequest({
  filter: {
    companyId: moveFields.companyId,
    postingId: moveFields.postingId,
    kind: moveFields.kind,
    variantId: moveFields.variantId,
  },
  range: { postedAt: moveFields.postedAt },
  sort: ["postedAt"],
});

/** A list of moves, with every condition a caller can write down. */
export const SearchMoves = Schema.Struct({
  ...ListMoves.fields,
  holding: Schema.optionalKey(
    Schema.Struct({
      lotIds: Schema.optionalKey(Schema.Array(Lot.LotId)),
      locationIds: Schema.optionalKey(Schema.Array(Location.LocationId)),
      sourceIds: Schema.optionalKey(Schema.Array(StockRecord.Text)),
      reversesIds: Schema.optionalKey(Schema.Array(StockMove.MoveId)),
    }),
  ),
});
/** A list of moves, as asked for. */
export type SearchMoves = typeof SearchMoves.Type;

const { fields: levelFields } = StockLevel.StockLevel;

/** What a list of stock levels may be filtered and sorted by. */
export const ListLevels = Api.listRequest({
  filter: {
    companyId: levelFields.companyId,
    warehouseId: levelFields.warehouseId,
    locationId: levelFields.locationId,
    variantId: levelFields.variantId,
    isEmpty: levelFields.isEmpty,
  },
  range: { onHand: levelFields.onHand },
  sort: ["onHand"],
});

/** A list of stock levels, with every condition a caller can write down. */
export const SearchLevels = Schema.Struct({
  ...ListLevels.fields,
  holding: Schema.optionalKey(
    Schema.Struct({ lotIds: Schema.optionalKey(Schema.Array(Lot.LotId)) }),
  ),
});
/** A list of stock levels, as asked for. */
export type SearchLevels = typeof SearchLevels.Type;

const { fields: lotFields } = Lot.Lot;

/** What a list of lots may be filtered and sorted by. */
export const ListLots = Api.listRequest({
  filter: {
    companyId: lotFields.companyId,
    variantId: lotFields.variantId,
    kind: lotFields.kind,
    code: lotFields.code,
  },
  range: {},
  sort: ["code"],
});

/** A list of lots, with every condition a caller can write down. */
export const SearchLots = Schema.Struct({
  ...ListLots.fields,
  holding: Schema.optionalKey(
    Schema.Struct({ expiresBy: Schema.optionalKey(CalendarDate.CalendarDate) }),
  ),
});
/** A list of lots, as asked for. */
export type SearchLots = typeof SearchLots.Type;

const { fields: reservationFields } = Reservation.Reservation;

/** What a list of reservations may be filtered and sorted by. */
export const ListReservations = Api.listRequest({
  filter: {
    companyId: reservationFields.companyId,
    warehouseId: reservationFields.warehouseId,
    variantId: reservationFields.variantId,
    demand: reservationFields.demand,
    documentId: reservationFields.documentId,
    isShort: reservationFields.isShort,
    status: reservationFields.status,
  },
  range: {},
  sort: ["documentId"],
});

const { fields: incomingFields } = IncomingStock.IncomingStock;

/** What a list of incoming stock may be filtered and sorted by. */
export const ListIncoming = Api.listRequest({
  filter: {
    companyId: incomingFields.companyId,
    warehouseId: incomingFields.warehouseId,
    variantId: incomingFields.variantId,
    supply: incomingFields.supply,
    documentId: incomingFields.documentId,
    status: incomingFields.status,
  },
  range: {},
  sort: ["documentId"],
});

const { fields: costFields } = StockCost.StockCost;

/** What a list of stock costs may be filtered and sorted by. */
export const ListCosts = Api.listRequest({
  filter: {
    companyId: costFields.companyId,
    variantId: costFields.variantId,
    method: costFields.method,
  },
  range: {},
  sort: ["variantId"],
});

const { fields: entryFields } = ValuationEntry.ValuationEntry;

/** What a list of valuation entries may be filtered and sorted by. */
export const ListEntries = Api.listRequest({
  filter: {
    companyId: entryFields.companyId,
    variantId: entryFields.variantId,
    kind: entryFields.kind,
    isProvisional: entryFields.isProvisional,
  },
  range: { postedAt: entryFields.postedAt },
  sort: ["postedAt"],
});

/** A list of valuation entries, with every condition a caller can write down. */
export const SearchEntries = Schema.Struct({
  ...ListEntries.fields,
  holding: Schema.optionalKey(
    Schema.Struct({
      moveIds: Schema.optionalKey(Schema.Array(StockMove.MoveId)),
      sourceIds: Schema.optionalKey(Schema.Array(StockRecord.Text)),
    }),
  ),
});
/** A list of valuation entries, as asked for. */
export type SearchEntries = typeof SearchEntries.Type;

const { fields: receiptFields } = StockReceipt.StockReceipt;

/** What a list of receipts may be filtered and sorted by. */
export const ListReceipts = Api.listRequest({
  filter: {
    companyId: receiptFields.companyId,
    number: receiptFields.number,
    warehouseId: receiptFields.warehouseId,
    status: receiptFields.status,
  },
  range: {},
  sort: ["number"],
});

/** A list of receipts, with every condition a caller can write down. */
export const SearchReceipts = Schema.Struct({
  ...ListReceipts.fields,
  holding: Schema.optionalKey(
    Schema.Struct({ originIds: Schema.optionalKey(Schema.Array(StockRecord.Text)) }),
  ),
});
/** A list of receipts, as asked for. */
export type SearchReceipts = typeof SearchReceipts.Type;

const { fields: transferFields } = StockTransfer.StockTransfer;

/** What a list of transfers may be filtered and sorted by. */
export const ListTransfers = Api.listRequest({
  filter: {
    companyId: transferFields.companyId,
    number: transferFields.number,
    fromWarehouseId: transferFields.fromWarehouseId,
    toWarehouseId: transferFields.toWarehouseId,
    status: transferFields.status,
  },
  range: {},
  sort: ["number"],
});

const { fields: adjustmentFields } = StockAdjustment.StockAdjustment;

/** What a list of adjustments may be filtered and sorted by. */
export const ListAdjustments = Api.listRequest({
  filter: {
    companyId: adjustmentFields.companyId,
    number: adjustmentFields.number,
    warehouseId: adjustmentFields.warehouseId,
    status: adjustmentFields.status,
    reason: adjustmentFields.reason,
  },
  range: {},
  sort: ["number"],
});

const { fields: stocktakeFields } = Stocktake.Stocktake;

/** What a list of stocktakes may be filtered and sorted by. */
export const ListStocktakes = Api.listRequest({
  filter: {
    companyId: stocktakeFields.companyId,
    number: stocktakeFields.number,
    warehouseId: stocktakeFields.warehouseId,
    status: stocktakeFields.status,
  },
  range: {},
  sort: ["number"],
});

const { fields: shipmentFields } = Shipment.Shipment;

/** What a list of shipments may be filtered and sorted by. */
export const ListShipments = Api.listRequest({
  filter: {
    companyId: shipmentFields.companyId,
    number: shipmentFields.number,
    warehouseId: shipmentFields.warehouseId,
    status: shipmentFields.status,
  },
  range: {},
  sort: ["number"],
});

/** A list of shipments, with every condition a caller can write down. */
export const SearchShipments = Schema.Struct({
  ...ListShipments.fields,
  holding: Schema.optionalKey(
    Schema.Struct({ documentIds: Schema.optionalKey(Schema.Array(StockRecord.Text)) }),
  ),
});
/** A list of shipments, as asked for. */
export type SearchShipments = typeof SearchShipments.Type;

const { fields: ruleFields } = ReplenishmentRule.ReplenishmentRule;

/** What a list of replenishment rules may be filtered and sorted by. */
export const ListRules = Api.listRequest({
  filter: {
    companyId: ruleFields.companyId,
    warehouseId: ruleFields.warehouseId,
    variantId: ruleFields.variantId,
    route: ruleFields.route,
  },
  range: {},
  sort: ["warehouseId"],
});

/** What a stocktake is submitted with. */
export const submission = {
  /** Whether to leave what was not counted as it is. */
  leaveUncounted: Schema.optionalKey(Schema.Boolean),
  /** What to tell whoever approves it. */
  comment: Schema.optionalKey(StockRecord.Text),
};

/** Runs a call of `Warehouses` as the caller. */
export const withWarehouses = <A, E extends BizError.BizError, R>(
  call: (warehouses: Warehouses.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Warehouses.Warehouses.use(call));

/** Runs a call of `Locations` as the caller. */
export const withLocations = <A, E extends BizError.BizError, R>(
  call: (locations: Locations.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Locations.Locations.use(call));

/** Runs a call of `InventorySettings` as the caller. */
export const withInventorySettings = <A, E extends BizError.BizError, R>(
  call: (settings: InventorySettings.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(InventorySettings.InventorySettings.use(call));

/** Runs a call of `Stock` as the caller. */
export const withStock = <A, E extends BizError.BizError, R>(
  call: (stock: Stock.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Stock.Stock.use(call));

/** Runs a call of `Lots` as the caller. */
export const withLots = <A, E extends BizError.BizError, R>(
  call: (lots: Lots.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Lots.Lots.use(call));

/** Runs a call of `Reservations` as the caller. */
export const withReservations = <A, E extends BizError.BizError, R>(
  call: (reservations: Reservations.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Reservations.Reservations.use(call));

/** Runs a call of `Arrivals` as the caller. */
export const withArrivals = <A, E extends BizError.BizError, R>(
  call: (arrivals: Arrivals.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Arrivals.Arrivals.use(call));

/** Runs a call of `Valuations` as the caller. */
export const withValuations = <A, E extends BizError.BizError, R>(
  call: (valuations: Valuations.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Valuations.Valuations.use(call));

/** Runs a call of `StockReports` as the caller. */
export const withReports = <A, E extends BizError.BizError, R>(
  call: (reports: StockReports.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(StockReports.StockReports.use(call));

/** Runs a call of `Receipts` as the caller. */
export const withReceipts = <A, E extends BizError.BizError, R>(
  call: (receipts: Receipts.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Receipts.Receipts.use(call));

/** Runs a call of `Transfers` as the caller. */
export const withTransfers = <A, E extends BizError.BizError, R>(
  call: (transfers: Transfers.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Transfers.Transfers.use(call));

/** Runs a call of `Adjustments` as the caller. */
export const withAdjustments = <A, E extends BizError.BizError, R>(
  call: (adjustments: Adjustments.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Adjustments.Adjustments.use(call));

/** Runs a call of `Stocktakes` as the caller. */
export const withStocktakes = <A, E extends BizError.BizError, R>(
  call: (stocktakes: Stocktakes.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Stocktakes.Stocktakes.use(call));

/** Runs a call of `Shipments` as the caller. */
export const withShipments = <A, E extends BizError.BizError, R>(
  call: (shipments: Shipments.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Shipments.Shipments.use(call));

/** Runs a call of `PackingSlipDocuments` as the caller. */
export const withPackingSlips = <A, E extends BizError.BizError, R>(
  call: (documents: PackingSlipDocuments.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(PackingSlipDocuments.PackingSlipDocuments.use(call));

/** Runs a call of `ReplenishmentRules` as the caller. */
export const withReplenishmentRules = <A, E extends BizError.BizError, R>(
  call: (rules: ReplenishmentRules.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(ReplenishmentRules.ReplenishmentRules.use(call));

/** Runs a list of warehouses. */
export const findWarehouses = ({ query, page }: typeof ListWarehouses.Type) =>
  withWarehouses((warehouses) => warehouses.find(query, page));

/** Runs a list of locations. */
export const findLocations = ({ query, page, holding }: SearchLocations) =>
  withLocations((locations) => locations.find({ ...query, ...holding }, page));

/** Runs a list of moves. */
export const findMoves = ({ query, page, holding }: SearchMoves) =>
  withStock((stock) => stock.moves({ ...query, ...holding }, page));

/** Runs a list of stock levels. */
export const findLevels = ({ query, page, holding }: SearchLevels) =>
  withStock((stock) => stock.levels({ ...query, ...holding }, page));

/** Runs a list of lots. */
export const findLots = ({ query, page, holding }: SearchLots) =>
  withLots((lots) => lots.find({ ...query, ...holding }, page));

/** Runs a list of reservations. */
export const findReservations = ({ query, page }: typeof ListReservations.Type) =>
  withReservations((reservations) => reservations.find(query, page));

/** Runs a list of incoming stock. */
export const findIncoming = ({ query, page }: typeof ListIncoming.Type) =>
  withArrivals((arrivals) => arrivals.find(query, page));

/** Runs a list of stock costs. */
export const findCosts = ({ query, page }: typeof ListCosts.Type) =>
  withValuations((valuations) => valuations.costs(query, page));

/** Runs a list of valuation entries. */
export const findEntries = ({ query, page, holding }: SearchEntries) =>
  withValuations((valuations) => valuations.entries({ ...query, ...holding }, page));

/** Runs a list of receipts. */
export const findReceipts = ({ query, page, holding }: SearchReceipts) =>
  withReceipts((receipts) => receipts.find({ ...query, ...holding }, page));

/** Runs a list of transfers. */
export const findTransfers = ({ query, page }: typeof ListTransfers.Type) =>
  withTransfers((transfers) => transfers.find(query, page));

/** Runs a list of adjustments. */
export const findAdjustments = ({ query, page }: typeof ListAdjustments.Type) =>
  withAdjustments((adjustments) => adjustments.find(query, page));

/** Runs a list of stocktakes. */
export const findStocktakes = ({ query, page }: typeof ListStocktakes.Type) =>
  withStocktakes((stocktakes) => stocktakes.find(query, page));

/** Runs a list of shipments. */
export const findShipments = ({ query, page, holding }: SearchShipments) =>
  withShipments((shipments) => shipments.find({ ...query, ...holding }, page));

/** Runs a list of replenishment rules. */
export const findRules = ({ query, page }: typeof ListRules.Type) =>
  withReplenishmentRules((rules) => rules.find(query, page));
