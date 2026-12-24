/**
 * The persistence port for stock levels, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * stock levels through the module's services.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Entity from "../Entity.js";
import { findIn, holds, isAmong, type PortOf } from "../internal/service.js";
import * as Memory from "../Memory.js";
import type * as Page from "../Page.js";
import type * as Query from "../Query.js";
import type * as Repository from "../Repository.js";
import { claiming } from "../internal/claiming.js";
import * as StockLevel from "./StockLevel.js";

/** Stock levels as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(StockLevel.ENTITY, StockLevel.StockLevel);

/** Which stock levels to find: those that meet every condition given. */
export interface StockLevelQuery extends Query.Query<StockLevel.StockLevel> {
  /** They are of one of these lots. */
  readonly lotIds?: ReadonlyArray<string>;
}

/** Whether one meets the conditions that a `Query` does not have. */
export const matches = (row: StockLevel.StockLevel, query: StockLevelQuery): boolean =>
  holds(Option.fromUndefinedOr(query.lotIds), isAmong(row.lotId));

/** What a repository of stock levels does. */
export interface Port extends Omit<PortOf<typeof entity>, "find"> {
  /** One page of the tenant's that match. */
  readonly find: (
    query: StockLevelQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<StockLevel.StockLevel, StockLevel.LevelId>["find"]>;
}

/** The persistence port for stock levels, scoped to the current tenant. */
export class StockLevelRepository extends Context.Service<StockLevelRepository, Port>()(
  "@effect-biz/inventory/StockLevelRepository/StockLevelRepository",
) {}

/**
 * An in-memory repository of stock levels, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as StockLevelRepository from "@thomasfosterau/effect-biz/inventory/StockLevelRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* StockLevelRepository.StockLevelRepository;
 *   return (yield* repository.find({ eq: { isEmpty: false } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(StockLevelRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<StockLevelRepository> = Layer.effect(
  StockLevelRepository,
  Effect.gen(function* () {
    const store = yield* Memory.makeStore<StockLevel.LevelId, StockLevel.StockLevel>();
    const repository = Memory.repository(store, entity);
    return StockLevelRepository.of({
      ...repository,
      ...(yield* claiming(StockLevel.ENTITY, StockLevel.keyOf, repository)),
      find: findIn(store, matches, { searchable: [] }),
    });
  }),
);
