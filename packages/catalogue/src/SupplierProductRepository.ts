/**
 * The persistence port for suppliers' terms, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * suppliers' terms through the package's services.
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
import * as SupplierProduct from "./SupplierProduct.js";

/** A supplier's terms for a product as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Entity.make(SupplierProduct.ENTITY, SupplierProduct.SupplierProduct);

/** The persistence port for suppliers' terms, scoped to the current tenant. */
export class SupplierProductRepository extends Context.Service<
  SupplierProductRepository,
  PortOf<typeof entity>
>()("@effect-biz-catalogue/SupplierProductRepository/SupplierProductRepository") {}

/**
 * An in-memory repository of suppliers' terms, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as SupplierProductRepository from "@thomasfosterau/effect-biz-catalogue/SupplierProductRepository";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* SupplierProductRepository.SupplierProductRepository;
 *   return (yield* repository.find({})).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(SupplierProductRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<SupplierProductRepository> = Layer.effect(
  SupplierProductRepository,
  Effect.map(
    Memory.makeStore<SupplierProduct.SupplierProductId, SupplierProduct.SupplierProduct>(),
    (store) => SupplierProductRepository.of(Memory.repository(store, entity)),
  ),
);
