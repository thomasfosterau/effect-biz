/** The repositories of inventory: they check no policy or rule and record no event. */

import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as IncomingStock from "@thomasfosterau/effect-biz/inventory/IncomingStock";
import * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as Lot from "@thomasfosterau/effect-biz/inventory/Lot";
import * as ReplenishmentRule from "@thomasfosterau/effect-biz/inventory/ReplenishmentRule";
import * as Reservation from "@thomasfosterau/effect-biz/inventory/Reservation";
import * as Settings from "@thomasfosterau/effect-biz/inventory/Settings";
import * as Shipment from "@thomasfosterau/effect-biz/inventory/Shipment";
import * as StockAdjustment from "@thomasfosterau/effect-biz/inventory/StockAdjustment";
import * as StockCost from "@thomasfosterau/effect-biz/inventory/StockCost";
import * as StockLevel from "@thomasfosterau/effect-biz/inventory/StockLevel";
import * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import * as StockReceipt from "@thomasfosterau/effect-biz/inventory/StockReceipt";
import * as Stocktake from "@thomasfosterau/effect-biz/inventory/Stocktake";
import * as StockTransfer from "@thomasfosterau/effect-biz/inventory/StockTransfer";
import * as ValuationEntry from "@thomasfosterau/effect-biz/inventory/ValuationEntry";
import * as Warehouse from "@thomasfosterau/effect-biz/inventory/Warehouse";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import { conditions, when } from "../../sql/internal/conditions.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Repository from "../../Repository.js";
import * as Internal from "./tables.js";

const given = Option.fromUndefinedOr;

const makePlaces = Effect.fnUntraced(function* () {
  const tables = yield* Internal.tables;
  const { among } = yield* conditions;
  const locations = yield* Repository.make({
    table: tables.locations,
    entity: Entity.make(Location.ENTITY, Location.Location),
    filterable: {
      companyId: "id",
      warehouseId: "id",
      code: "text",
      kind: "text",
      isPickable: "boolean",
    },
    searchable: ["code"],
  });

  return {
    warehouses: yield* Repository.make({
      table: tables.warehouses,
      entity: Entity.make(Warehouse.ENTITY, Warehouse.Warehouse),
      filterable: { companyId: "id", code: "text", name: "text" },
      searchable: ["code", "name"],
    }),
    locations: {
      ...locations,
      find: (query: Location.LocationQuery, request: Page.Request = {}) =>
        locations.findWhere(
          query,
          request,
          when(given(query.parentIds), (ids) => among("parent_id", ids)),
        ),
    },
    settings: yield* Repository.make({
      table: tables.settings,
      entity: Entity.make(Settings.ENTITY, Settings.Settings),
      filterable: { companyId: "id" },
    }),
    rules: yield* Repository.make({
      table: tables.rules,
      entity: Entity.make(ReplenishmentRule.ENTITY, ReplenishmentRule.ReplenishmentRule),
      filterable: { companyId: "id", warehouseId: "id", variantId: "id", route: "text" },
    }),
  };
});

const makeStock = Effect.fnUntraced(function* () {
  const tables = yield* Internal.tables;
  const { sql, among, inside } = yield* conditions;
  const lots = yield* Repository.make({
    table: tables.lots,
    entity: Entity.make(Lot.ENTITY, Lot.Lot),
    filterable: { companyId: "id", variantId: "id", kind: "text", code: "text" },
    searchable: ["code"],
  });
  const moves = yield* Repository.make({
    table: tables.moves,
    entity: Entity.make(StockMove.ENTITY, StockMove.StockMove),
    filterable: {
      companyId: "id",
      postingId: "id",
      kind: "text",
      variantId: "id",
      postedAt: "timestamp",
    },
  });
  const levels = yield* Repository.make({
    table: tables.levels,
    entity: Entity.make(StockLevel.ENTITY, StockLevel.StockLevel),
    filterable: {
      companyId: "id",
      warehouseId: "id",
      locationId: "id",
      variantId: "id",
      onHand: "decimal",
      isEmpty: "boolean",
    },
  });

  const reservations = yield* Repository.make({
    table: tables.reservations,
    entity: Entity.make(Reservation.ENTITY, Reservation.Reservation),
    filterable: {
      companyId: "id",
      warehouseId: "id",
      variantId: "id",
      demand: "text",
      documentId: "text",
      isShort: "boolean",
      status: "text",
    },
  });

  return {
    lots: {
      ...lots,
      find: (query: Lot.LotQuery, request: Page.Request = {}) =>
        lots.findWhere(
          query,
          request,
          query.expiresBy === undefined ? [] : [sql`expires_on <= ${query.expiresBy}`],
        ),
    },
    // A move is never written again.
    moves: {
      insert: moves.insert,
      get: moves.get,
      getMany: moves.getMany,
      find: (query: StockMove.StockMoveQuery, request: Page.Request = {}) =>
        moves.findWhere(query, request, [
          ...when(given(query.lotIds), (ids) => among("lot_id", ids)),
          ...when(
            given(query.locationIds),
            (ids) =>
              sql`(${sql.or([
                inside("from_place", ["locationId"], ids),
                inside("to_place", ["locationId"], ids),
              ])})`,
          ),
          ...when(given(query.sourceIds), (ids) => inside("source", ["id"], ids)),
          ...when(given(query.reversesIds), (ids) => among("reverses_id", ids)),
        ]),
    },
    levels: {
      ...levels,
      find: (query: StockLevel.StockLevelQuery, request: Page.Request = {}) =>
        levels.findWhere(
          query,
          request,
          when(given(query.lotIds), (ids) => among("lot_id", ids)),
        ),
    },
    reservations: {
      ...reservations,
      find: (query: Reservation.ReservationQuery, request: Page.Request = {}) =>
        reservations.findWhere(
          query,
          request,
          Option.toArray(
            Option.map(
              given(query.wantedSince),
              (day) =>
                sql`(requested_on >= ${day} OR (requested_on IS NULL AND created_at >= ${`${day}T00:00:00.000Z`}))`,
            ),
          ),
        ),
    },
    incoming: yield* Repository.make({
      table: tables.incoming,
      entity: Entity.make(IncomingStock.ENTITY, IncomingStock.IncomingStock),
      filterable: {
        companyId: "id",
        warehouseId: "id",
        variantId: "id",
        supply: "text",
        documentId: "text",
        status: "text",
      },
    }),
  };
});

const makeValuation = Effect.fnUntraced(function* () {
  const tables = yield* Internal.tables;
  const { among, inside } = yield* conditions;
  const entries = yield* Repository.make({
    table: tables.entries,
    entity: Entity.make(ValuationEntry.ENTITY, ValuationEntry.ValuationEntry),
    filterable: {
      companyId: "id",
      variantId: "id",
      kind: "text",
      isProvisional: "boolean",
      postedAt: "timestamp",
    },
  });

  return {
    costs: yield* Repository.make({
      table: tables.costs,
      entity: Entity.make(StockCost.ENTITY, StockCost.StockCost),
      filterable: { companyId: "id", variantId: "id", method: "text" },
    }),
    // An entry is never written again.
    entries: {
      insert: entries.insert,
      get: entries.get,
      getMany: entries.getMany,
      find: (query: ValuationEntry.ValuationEntryQuery, request: Page.Request = {}) =>
        entries.findWhere(query, request, [
          ...when(given(query.moveIds), (ids) => among("move_id", ids)),
          ...when(given(query.sourceIds), (ids) => inside("source", ["id"], ids)),
        ]),
    },
  };
});

const makeDocuments = Effect.fnUntraced(function* () {
  const tables = yield* Internal.tables;
  const { inside, insideAny } = yield* conditions;
  const receipts = yield* Repository.make({
    table: tables.receipts,
    entity: Entity.make(StockReceipt.ENTITY, StockReceipt.StockReceipt),
    filterable: { companyId: "id", number: "text", warehouseId: "id", status: "text" },
    searchable: ["number"],
  });
  const shipments = yield* Repository.make({
    table: tables.shipments,
    entity: Entity.make(Shipment.ENTITY, Shipment.Shipment),
    filterable: { companyId: "id", number: "text", warehouseId: "id", status: "text" },
    searchable: ["number"],
  });

  return {
    receipts: {
      ...receipts,
      find: (query: StockReceipt.StockReceiptQuery, request: Page.Request = {}) =>
        receipts.findWhere(
          query,
          request,
          when(given(query.originIds), (ids) => inside("origin", ["id"], ids)),
        ),
    },
    transfers: yield* Repository.make({
      table: tables.transfers,
      entity: Entity.make(StockTransfer.ENTITY, StockTransfer.StockTransfer),
      filterable: {
        companyId: "id",
        number: "text",
        fromWarehouseId: "id",
        toWarehouseId: "id",
        status: "text",
      },
      searchable: ["number"],
    }),
    adjustments: yield* Repository.make({
      table: tables.adjustments,
      entity: Entity.make(StockAdjustment.ENTITY, StockAdjustment.StockAdjustment),
      filterable: {
        companyId: "id",
        number: "text",
        warehouseId: "id",
        status: "text",
        reason: "text",
      },
      searchable: ["number"],
    }),
    stocktakes: yield* Repository.make({
      table: tables.stocktakes,
      entity: Entity.make(Stocktake.ENTITY, Stocktake.Stocktake),
      filterable: { companyId: "id", number: "text", warehouseId: "id", status: "text" },
      searchable: ["number"],
    }),
    shipments: {
      ...shipments,
      find: (query: Shipment.ShipmentQuery, request: Page.Request = {}) =>
        shipments.findWhere(
          query,
          request,
          when(given(query.documentIds), (ids) => insideAny("lines", [["documentId"]], ids)),
        ),
    },
  };
});

const make = Effect.fnUntraced(function* () {
  return {
    ...(yield* makePlaces()),
    ...(yield* makeStock()),
    ...(yield* makeValuation()),
    ...(yield* makeDocuments()),
  };
});

type Repositories = Effect.Success<ReturnType<typeof make>>;

/** The repositories of inventory over the host's database, by what they keep. */
export class InventoryStores extends Context.Service<InventoryStores, Repositories>()(
  "@effect-biz/orm/inventory/internal/stores/InventoryStores",
) {
  /** All of them, made once for whatever shares this layer. */
  static readonly layer = Layer.effect(InventoryStores, make());

  /** Gives them to an effect that is not a layer. */
  static readonly provide = Effect.provideServiceEffect(InventoryStores, make());

  /** One of them. */
  static readonly from = <K extends keyof Repositories>(
    key: K,
  ): Effect.Effect<Repositories[K], never, InventoryStores> =>
    Effect.map(Effect.service(InventoryStores), (stores) => stores[key]);
}

/** What an effect over the stores asks the host for once it has them. */
export type InventoryNeeds<E extends Effect.Effect<unknown, unknown, unknown>> =
  | Exclude<Effect.Services<E>, InventoryStores>
  | Layer.Services<typeof InventoryStores.layer>;
