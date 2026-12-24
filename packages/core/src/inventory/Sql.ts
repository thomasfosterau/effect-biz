/**
 * Inventory in the host's database: Postgres, SQLite or Cloudflare D1.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the repositories over them, in place of each one's
 * `layerMemory`.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Dialect from "../sql/Dialect.js";
import { conditions, when } from "../sql/internal/conditions.js";
import type * as Migrator from "../sql/Migrator.js";
import * as SqlRepository from "../sql/SqlRepository.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import * as IncomingStockRepository from "./IncomingStockRepository.js";
import * as Internal from "./internal/tables.js";
import * as StockReceiptRepository from "./StockReceiptRepository.js";
import * as StockTransferRepository from "./StockTransferRepository.js";
import * as StockAdjustmentRepository from "./StockAdjustmentRepository.js";
import * as StocktakeRepository from "./StocktakeRepository.js";
import * as ShipmentRepository from "./ShipmentRepository.js";
import * as ReplenishmentRuleRepository from "./ReplenishmentRuleRepository.js";
import * as LocationRepository from "./LocationRepository.js";
import * as LotRepository from "./LotRepository.js";
import * as ReservationRepository from "./ReservationRepository.js";
import * as SettingsRepository from "./SettingsRepository.js";
import * as StockCostRepository from "./StockCostRepository.js";
import * as StockLevelRepository from "./StockLevelRepository.js";
import * as StockMoveRepository from "./StockMoveRepository.js";
import * as ValuationEntryRepository from "./ValuationEntryRepository.js";
import * as WarehouseRepository from "./WarehouseRepository.js";

/**
 * The tables of the inventory module, for `Migrator.run`: list it with
 * `Foundation.module`.
 */
export const module: Migrator.Module = {
  name: "inventory",
  dependsOn: ["core"],
  migrations: Internal.migrations,
};

const warehouses = Layer.effect(
  WarehouseRepository.WarehouseRepository,
  Effect.flatMap(Internal.names, (names) =>
    SqlRepository.make(Internal.warehouseOptions(names.warehouses)),
  ),
);

const locations = Layer.effect(
  LocationRepository.LocationRepository,
  Effect.gen(function* () {
    const { among } = yield* conditions;
    const { findWhere, ...repository } = yield* SqlRepository.make(
      Internal.locationOptions((yield* Internal.names).locations),
    );
    return LocationRepository.LocationRepository.of({
      ...repository,
      find: (query, request = {}) =>
        findWhere(
          query,
          request,
          when(Option.fromUndefinedOr(query.parentIds), (ids) => among("parent_id", ids)),
        ),
    });
  }),
);

const settings = Layer.effect(
  SettingsRepository.SettingsRepository,
  Effect.flatMap(Internal.names, (names) =>
    SqlRepository.make(Internal.settingsOptions(names.settings)),
  ),
);

const lots = Layer.effect(
  LotRepository.LotRepository,
  Effect.gen(function* () {
    const { sql } = yield* conditions;
    const { findWhere, ...repository } = yield* SqlRepository.make(
      Internal.lotOptions((yield* Internal.names).lots),
    );
    return LotRepository.LotRepository.of({
      ...repository,
      find: (query, request = {}) =>
        findWhere(
          query,
          request,
          query.expiresBy === undefined ? [] : [sql`expires_on <= ${query.expiresBy}`],
        ),
    });
  }),
);

const moves = Layer.effect(
  StockMoveRepository.StockMoveRepository,
  Effect.gen(function* () {
    const { sql, among, inside } = yield* conditions;
    const { findWhere, insert, get, getMany } = yield* SqlRepository.make(
      Internal.moveOptions((yield* Internal.names).moves),
    );
    return StockMoveRepository.StockMoveRepository.of({
      insert,
      get,
      getMany,
      find: (query, request = {}) =>
        findWhere(query, request, [
          ...when(Option.fromUndefinedOr(query.lotIds), (ids) => among("lot_id", ids)),
          ...when(
            Option.fromUndefinedOr(query.locationIds),
            (ids) =>
              sql`(${sql.or([
                inside("from_place", ["locationId"], ids),
                inside("to_place", ["locationId"], ids),
              ])})`,
          ),
          ...when(Option.fromUndefinedOr(query.sourceIds), (ids) => inside("source", ["id"], ids)),
          ...when(Option.fromUndefinedOr(query.reversesIds), (ids) => among("reverses_id", ids)),
        ]),
    });
  }),
);

const levels = Layer.effect(
  StockLevelRepository.StockLevelRepository,
  Effect.gen(function* () {
    const { among } = yield* conditions;
    const { findWhere, ...repository } = yield* SqlRepository.make(
      Internal.levelOptions((yield* Internal.names).levels),
    );
    return StockLevelRepository.StockLevelRepository.of({
      ...repository,
      find: (query, request = {}) =>
        findWhere(
          query,
          request,
          when(Option.fromUndefinedOr(query.lotIds), (ids) => among("lot_id", ids)),
        ),
    });
  }),
);

const reservations = Layer.effect(
  ReservationRepository.ReservationRepository,
  Effect.flatMap(Internal.names, (names) =>
    SqlRepository.make(Internal.reservationOptions(names.reservations)),
  ),
);

const costs = Layer.effect(
  StockCostRepository.StockCostRepository,
  Effect.flatMap(Internal.names, (names) => SqlRepository.make(Internal.costOptions(names.costs))),
);

const entries = Layer.effect(
  ValuationEntryRepository.ValuationEntryRepository,
  Effect.gen(function* () {
    const { among } = yield* conditions;
    const { findWhere, insert, get, getMany } = yield* SqlRepository.make(
      Internal.entryOptions((yield* Internal.names).entries),
    );
    return ValuationEntryRepository.ValuationEntryRepository.of({
      insert,
      get,
      getMany,
      find: (query, request = {}) =>
        findWhere(
          query,
          request,
          when(Option.fromUndefinedOr(query.moveIds), (ids) => among("move_id", ids)),
        ),
    });
  }),
);

const incoming = Layer.effect(
  IncomingStockRepository.IncomingStockRepository,
  Effect.flatMap(Internal.names, (names) =>
    SqlRepository.make(Internal.incomingOptions(names.incoming)),
  ),
);

const receipts = Layer.effect(
  StockReceiptRepository.StockReceiptRepository,
  Effect.gen(function* () {
    const { inside } = yield* conditions;
    const { findWhere, ...repository } = yield* SqlRepository.make(
      Internal.receiptOptions((yield* Internal.names).receipts),
    );
    return StockReceiptRepository.StockReceiptRepository.of({
      ...repository,
      find: (query, request = {}) =>
        findWhere(
          query,
          request,
          when(Option.fromUndefinedOr(query.originIds), (ids) => inside("origin", ["id"], ids)),
        ),
    });
  }),
);

const shipments = Layer.effect(
  ShipmentRepository.ShipmentRepository,
  Effect.gen(function* () {
    const { insideAny } = yield* conditions;
    const { findWhere, ...repository } = yield* SqlRepository.make(
      Internal.shipmentOptions((yield* Internal.names).shipments),
    );
    return ShipmentRepository.ShipmentRepository.of({
      ...repository,
      find: (query, request = {}) =>
        findWhere(
          query,
          request,
          when(Option.fromUndefinedOr(query.documentIds), (ids) =>
            insideAny("lines", [["documentId"]], ids),
          ),
        ),
    });
  }),
);

const transfers = Layer.effect(
  StockTransferRepository.StockTransferRepository,
  Effect.flatMap(Internal.names, (names) =>
    SqlRepository.make(Internal.transferOptions(names.transfers)),
  ),
);

const adjustments = Layer.effect(
  StockAdjustmentRepository.StockAdjustmentRepository,
  Effect.flatMap(Internal.names, (names) =>
    SqlRepository.make(Internal.adjustmentOptions(names.adjustments)),
  ),
);

const stocktakes = Layer.effect(
  StocktakeRepository.StocktakeRepository,
  Effect.flatMap(Internal.names, (names) =>
    SqlRepository.make(Internal.stocktakeOptions(names.stocktakes)),
  ),
);

const rules = Layer.effect(
  ReplenishmentRuleRepository.ReplenishmentRuleRepository,
  Effect.flatMap(Internal.names, (names) => SqlRepository.make(Internal.ruleOptions(names.rules))),
);

/**
 * The inventory module's repositories, over the tables of {@link module}.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as InventorySql from "@thomasfosterau/effect-biz/inventory/Sql";
 * import * as StockLevelRepository from "@thomasfosterau/effect-biz/inventory/StockLevelRepository";
 * import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
 *
 * const program = Effect.gen(function* () {
 *   yield* Migrator.run([Foundation.module, InventorySql.module]);
 *   const levels = yield* StockLevelRepository.StockLevelRepository;
 *   return (yield* levels.find({ eq: { isEmpty: false } })).items.length;
 * });
 *
 * const layer = InventorySql.layer.pipe(
 *   Layer.provideMerge(SqlUnitOfWork.layer()),
 *   Layer.provideMerge(Testing.layerSqlite), // your own database instead
 * );
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *   ),
 * ).then(console.log); // 0
 * ```
 */
export const layer: Layer.Layer<
  | WarehouseRepository.WarehouseRepository
  | LocationRepository.LocationRepository
  | SettingsRepository.SettingsRepository
  | LotRepository.LotRepository
  | StockMoveRepository.StockMoveRepository
  | StockLevelRepository.StockLevelRepository
  | ReservationRepository.ReservationRepository
  | StockCostRepository.StockCostRepository
  | ValuationEntryRepository.ValuationEntryRepository
  | IncomingStockRepository.IncomingStockRepository
  | StockReceiptRepository.StockReceiptRepository
  | StockTransferRepository.StockTransferRepository
  | StockAdjustmentRepository.StockAdjustmentRepository
  | StocktakeRepository.StocktakeRepository
  | ShipmentRepository.ShipmentRepository
  | ReplenishmentRuleRepository.ReplenishmentRuleRepository,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> = Layer.mergeAll(
  warehouses,
  locations,
  settings,
  lots,
  moves,
  levels,
  reservations,
  costs,
  entries,
  incoming,
  receipts,
  transfers,
  adjustments,
  stocktakes,
  shipments,
  rules,
);
