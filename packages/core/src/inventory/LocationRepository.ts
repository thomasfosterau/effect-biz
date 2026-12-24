/**
 * The persistence port for locations, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * locations through the module's services.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import * as Entity from "../Entity.js";
import { findIn, holds, isAmong, type PortOf } from "../internal/service.js";
import * as Memory from "../Memory.js";
import type * as Page from "../Page.js";
import type * as Query from "../Query.js";
import type * as Repository from "../Repository.js";
import { claiming } from "../internal/claiming.js";
import * as Location from "./Location.js";

/** Locations as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(Location.ENTITY, Location.Location);

/** Which locations to find: those that meet every condition given. */
export interface LocationQuery extends Query.Query<Location.Location> {
  /** They are directly within one of these. */
  readonly parentIds?: ReadonlyArray<string>;
}

/** Whether one meets the conditions that a `Query` does not have. */
export const matches = (row: Location.Location, query: LocationQuery): boolean =>
  holds(Option.fromUndefinedOr(query.parentIds), isAmong(row.parentId));

/** What a repository of locations does. */
export interface Port extends Omit<PortOf<typeof entity>, "find"> {
  /** One page of the tenant's that match. */
  readonly find: (
    query: LocationQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<Location.Location, Location.LocationId>["find"]>;
}

/** No two locations of a warehouse have one code. */
const keyOf = ({ warehouseId, code }: Location.Location): string =>
  `${warehouseId}/${Str.toLowerCase(code)}`;

/** The persistence port for locations, scoped to the current tenant. */
export class LocationRepository extends Context.Service<LocationRepository, Port>()(
  "@effect-biz/inventory/LocationRepository/LocationRepository",
) {}

/**
 * An in-memory repository of locations, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as LocationRepository from "@thomasfosterau/effect-biz/inventory/LocationRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* LocationRepository.LocationRepository;
 *   return (yield* repository.find({ eq: { kind: "internal" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(LocationRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<LocationRepository> = Layer.effect(
  LocationRepository,
  Effect.gen(function* () {
    const store = yield* Memory.makeStore<Location.LocationId, Location.Location>();
    const repository = Memory.repository(store, entity);
    return LocationRepository.of({
      ...repository,
      ...(yield* claiming(Location.ENTITY, keyOf, repository)),
      find: findIn(store, matches, { searchable: [] }),
    });
  }),
);
