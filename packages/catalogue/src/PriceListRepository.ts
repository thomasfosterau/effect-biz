/**
 * The persistence port for price lists, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * price lists through the package's services.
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
import * as PriceList from "./PriceList.js";

/** A price list as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Entity.make(PriceList.ENTITY, PriceList.PriceList);

/** The persistence port for price lists, scoped to the current tenant. */
export class PriceListRepository extends Context.Service<
  PriceListRepository,
  PortOf<typeof entity>
>()("@effect-biz-catalogue/PriceListRepository/PriceListRepository") {}

/**
 * An in-memory repository of price lists, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as PriceListRepository from "@thomasfosterau/effect-biz-catalogue/PriceListRepository";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* PriceListRepository.PriceListRepository;
 *   return (yield* repository.find({})).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(PriceListRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<PriceListRepository> = Layer.effect(
  PriceListRepository,
  Effect.map(Memory.makeStore<PriceList.PriceListId, PriceList.PriceList>(), (store) =>
    PriceListRepository.of(Memory.repository(store, entity, { searchable: ["name"] })),
  ),
);
