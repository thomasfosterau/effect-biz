/**
 * The persistence port for replenishment rules, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * replenishment rules through the module's services.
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
import { claiming } from "../internal/claiming.js";
import * as ReplenishmentRule from "./ReplenishmentRule.js";

/** Replenishment rules as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(ReplenishmentRule.ENTITY, ReplenishmentRule.ReplenishmentRule);

/** What a repository of replenishment rules does. */
export type Port = PortOf<typeof entity>;

/** A warehouse has one rule for each variant. */
const keyOf = ({
  companyId,
  warehouseId,
  variantId,
}: ReplenishmentRule.ReplenishmentRule): string => [companyId, warehouseId, variantId].join("/");

/** The persistence port for replenishment rules, scoped to the current tenant. */
export class ReplenishmentRuleRepository extends Context.Service<
  ReplenishmentRuleRepository,
  Port
>()("@effect-biz/inventory/ReplenishmentRuleRepository/ReplenishmentRuleRepository") {}

/**
 * An in-memory repository of replenishment rules, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as ReplenishmentRuleRepository from "@thomasfosterau/effect-biz/inventory/ReplenishmentRuleRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* ReplenishmentRuleRepository.ReplenishmentRuleRepository;
 *   return (yield* repository.find({ eq: { route: "buy" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(ReplenishmentRuleRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<ReplenishmentRuleRepository> = Layer.effect(
  ReplenishmentRuleRepository,
  Effect.gen(function* () {
    const store = yield* Memory.makeStore<
      ReplenishmentRule.RuleId,
      ReplenishmentRule.ReplenishmentRule
    >();
    const repository = Memory.repository(store, entity);
    return ReplenishmentRuleRepository.of({
      ...repository,
      ...(yield* claiming(ReplenishmentRule.ENTITY, keyOf, repository)),
    });
  }),
);
