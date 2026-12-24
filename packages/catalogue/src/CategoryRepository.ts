/**
 * The persistence port for categories, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * categories through the package's services.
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
import * as Category from "./Category.js";

/** A category as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Entity.make(Category.ENTITY, Category.Category);

/** The persistence port for categories, scoped to the current tenant. */
export class CategoryRepository extends Context.Service<
  CategoryRepository,
  PortOf<typeof entity>
>()("@effect-biz-catalogue/CategoryRepository/CategoryRepository") {}

/**
 * An in-memory repository of categories, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as CategoryRepository from "@thomasfosterau/effect-biz-catalogue/CategoryRepository";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* CategoryRepository.CategoryRepository;
 *   return (yield* repository.find({})).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(CategoryRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<CategoryRepository> = Layer.effect(
  CategoryRepository,
  Effect.map(Memory.makeStore<Category.CategoryId, Category.Category>(), (store) =>
    CategoryRepository.of(Memory.repository(store, entity, { searchable: ["name"] })),
  ),
);
