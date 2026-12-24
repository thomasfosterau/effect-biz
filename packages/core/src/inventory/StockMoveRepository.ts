/**
 * The persistence port for moves, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * moves through the module's services.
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
import * as StockMove from "./StockMove.js";
import * as StockRecord from "./StockRecord.js";

/** Moves as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(StockMove.ENTITY, StockMove.StockMove);

/** Which moves to find: those that meet every condition given. */
export interface StockMoveQuery extends Query.Query<StockMove.StockMove> {
  /** They are of one of these lots. */
  readonly lotIds?: ReadonlyArray<string>;
  /** They are from or to one of these locations. */
  readonly locationIds?: ReadonlyArray<string>;
  /** They are for one of these documents. */
  readonly sourceIds?: ReadonlyArray<string>;
  /** They take back one of these. */
  readonly reversesIds?: ReadonlyArray<string>;
}

const isIn = (place: StockRecord.Place, locationIds: ReadonlyArray<string>) =>
  StockRecord.isLocation(place) && locationIds.includes(place.locationId);

const isAt =
  ({ from, to }: StockMove.StockMove) =>
  (locationIds: ReadonlyArray<string>) =>
    isIn(from, locationIds) || isIn(to, locationIds);

/** Whether one meets the conditions that a `Query` does not have. */
export const matches = (row: StockMove.StockMove, query: StockMoveQuery): boolean =>
  holds(Option.fromUndefinedOr(query.lotIds), isAmong(row.lotId)) &&
  holds(Option.fromUndefinedOr(query.locationIds), isAt(row)) &&
  holds(Option.fromUndefinedOr(query.sourceIds), isAmong(Option.map(row.source, ({ id }) => id))) &&
  holds(Option.fromUndefinedOr(query.reversesIds), isAmong(row.reversesId));

/** What a repository of moves does; none is ever changed. */
export interface Port extends Omit<
  PortOf<typeof entity>,
  "find" | "update" | "archive" | "restore" | "execute"
> {
  /** One page of the tenant's that match. */
  readonly find: (
    query: StockMoveQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<StockMove.StockMove, StockMove.MoveId>["find"]>;
}

/** A move is taken back once. */
const keyOf = ({ id, reversesId }: StockMove.StockMove): string =>
  Option.match(reversesId, { onNone: (): string => id, onSome: (each) => `reverses ${each}` });

/** The persistence port for moves, scoped to the current tenant. */
export class StockMoveRepository extends Context.Service<StockMoveRepository, Port>()(
  "@effect-biz/inventory/StockMoveRepository/StockMoveRepository",
) {}

/**
 * An in-memory repository of moves, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as StockMoveRepository from "@thomasfosterau/effect-biz/inventory/StockMoveRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* StockMoveRepository.StockMoveRepository;
 *   return (yield* repository.find({ eq: { kind: "receipt" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(StockMoveRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<StockMoveRepository> = Layer.effect(
  StockMoveRepository,
  Effect.gen(function* () {
    const store = yield* Memory.makeStore<StockMove.MoveId, StockMove.StockMove>();
    const repository = Memory.repository(store, entity);
    return StockMoveRepository.of({
      ...repository,
      ...(yield* claiming(StockMove.ENTITY, keyOf, repository)),
      find: findIn(store, matches, { searchable: [] }),
    });
  }),
);
