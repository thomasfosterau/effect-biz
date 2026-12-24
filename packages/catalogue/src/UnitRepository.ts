/**
 * The persistence port for units, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * units through the package's services.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as Memory from "@thomasfosterau/effect-biz/Memory";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { PortOf } from "./internal/service.js";
import * as Unit from "./Unit.js";

/** A unit as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Entity.make(Unit.ENTITY, Unit.Unit);

/** The persistence port for units, scoped to the current tenant. */
export class UnitRepository extends Context.Service<UnitRepository, PortOf<typeof entity>>()(
  "@effect-biz-catalogue/UnitRepository/UnitRepository",
) {}

/**
 * An in-memory repository of units, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitRepository from "@thomasfosterau/effect-biz-catalogue/UnitRepository";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* UnitRepository.UnitRepository;
 *   return (yield* repository.find({})).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(UnitRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<UnitRepository> = Layer.effect(
  UnitRepository,
  Effect.map(Memory.makeStore<Unit.UnitId, Unit.Unit>(), (store) =>
    UnitRepository.of(Memory.repository(store, entity, { searchable: ["name"] })),
  ),
);
