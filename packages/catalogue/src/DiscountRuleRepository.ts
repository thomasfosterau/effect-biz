/**
 * The persistence port for discount rules, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * discount rules through the package's services.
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
import * as DiscountRule from "./DiscountRule.js";

/** A discount rule as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Entity.make(DiscountRule.ENTITY, DiscountRule.DiscountRule);

/** The persistence port for discount rules, scoped to the current tenant. */
export class DiscountRuleRepository extends Context.Service<
  DiscountRuleRepository,
  PortOf<typeof entity>
>()("@effect-biz-catalogue/DiscountRuleRepository/DiscountRuleRepository") {}

/**
 * An in-memory repository of discount rules, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as DiscountRuleRepository from "@thomasfosterau/effect-biz-catalogue/DiscountRuleRepository";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* DiscountRuleRepository.DiscountRuleRepository;
 *   return (yield* repository.find({})).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(DiscountRuleRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<DiscountRuleRepository> = Layer.effect(
  DiscountRuleRepository,
  Effect.map(Memory.makeStore<DiscountRule.DiscountRuleId, DiscountRule.DiscountRule>(), (store) =>
    DiscountRuleRepository.of(Memory.repository(store, entity, { searchable: ["name"] })),
  ),
);
