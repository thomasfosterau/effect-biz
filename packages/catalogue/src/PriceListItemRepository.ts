/**
 * The persistence port for price list items, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * price list items through the package's services.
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
import * as PriceListItem from "./PriceListItem.js";

/** A price list's item as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Entity.make(PriceListItem.ENTITY, PriceListItem.PriceListItem);

/** The persistence port for price list items, scoped to the current tenant. */
export class PriceListItemRepository extends Context.Service<
  PriceListItemRepository,
  PortOf<typeof entity>
>()("@effect-biz-catalogue/PriceListItemRepository/PriceListItemRepository") {}

/**
 * An in-memory repository of price list items, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as PriceListItemRepository from "@thomasfosterau/effect-biz-catalogue/PriceListItemRepository";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* PriceListItemRepository.PriceListItemRepository;
 *   return (yield* repository.find({})).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(PriceListItemRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<PriceListItemRepository> = Layer.effect(
  PriceListItemRepository,
  Effect.map(
    Memory.makeStore<PriceListItem.PriceListItemId, PriceListItem.PriceListItem>(),
    (store) => PriceListItemRepository.of(Memory.repository(store, entity)),
  ),
);
