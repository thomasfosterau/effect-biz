/**
 * The persistence port for attributes, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * attributes through the package's services.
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
import * as Attribute from "./Attribute.js";

/** An attribute as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Entity.make(Attribute.ENTITY, Attribute.Attribute);

/** The persistence port for attributes, scoped to the current tenant. */
export class AttributeRepository extends Context.Service<
  AttributeRepository,
  PortOf<typeof entity>
>()("@effect-biz-catalogue/AttributeRepository/AttributeRepository") {}

/**
 * An in-memory repository of attributes, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as AttributeRepository from "@thomasfosterau/effect-biz-catalogue/AttributeRepository";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* AttributeRepository.AttributeRepository;
 *   return (yield* repository.find({})).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(AttributeRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<AttributeRepository> = Layer.effect(
  AttributeRepository,
  Effect.map(Memory.makeStore<Attribute.AttributeId, Attribute.Attribute>(), (store) =>
    AttributeRepository.of(Memory.repository(store, entity, { searchable: ["name"] })),
  ),
);
