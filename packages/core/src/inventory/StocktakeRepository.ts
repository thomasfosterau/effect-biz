/**
 * The persistence port for stocktakes, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * stocktakes through the module's services.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Entity from "../Entity.js";
import { type PortOf } from "../internal/service.js";
import * as Memory from "../Memory.js";
import * as Stocktake from "./Stocktake.js";

/** Stocktakes as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(Stocktake.ENTITY, Stocktake.Stocktake);

/** What a repository of stocktakes does. */
export type Port = PortOf<typeof entity>;

/** The persistence port for stocktakes, scoped to the current tenant. */
export class StocktakeRepository extends Context.Service<StocktakeRepository, Port>()(
  "@effect-biz/inventory/StocktakeRepository/StocktakeRepository",
) {}

/**
 * An in-memory repository of stocktakes, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as StocktakeRepository from "@thomasfosterau/effect-biz/inventory/StocktakeRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* StocktakeRepository.StocktakeRepository;
 *   return (yield* repository.find({ eq: { status: "counting" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(StocktakeRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<StocktakeRepository> = Layer.effect(
  StocktakeRepository,
  Effect.map(Memory.makeStore<Stocktake.StocktakeId, Stocktake.Stocktake>(), (store) =>
    StocktakeRepository.of({ ...Memory.repository(store, entity) }),
  ),
);
