/**
 * The persistence port for stock costs, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * stock costs through the module's services.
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
import * as StockCost from "./StockCost.js";

/** Stock costs as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(StockCost.ENTITY, StockCost.StockCost);

/** What a repository of stock costs does. */
export type Port = PortOf<typeof entity>;

/** A company has one of these for each variant. */
const keyOf = ({ companyId, variantId }: StockCost.StockCost): string =>
  `${companyId}/${variantId}`;

/** The persistence port for stock costs, scoped to the current tenant. */
export class StockCostRepository extends Context.Service<StockCostRepository, Port>()(
  "@effect-biz/inventory/StockCostRepository/StockCostRepository",
) {}

/**
 * An in-memory repository of stock costs, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as StockCostRepository from "@thomasfosterau/effect-biz/inventory/StockCostRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* StockCostRepository.StockCostRepository;
 *   return (yield* repository.find({ eq: { method: "fifo" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(StockCostRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<StockCostRepository> = Layer.effect(
  StockCostRepository,
  Effect.gen(function* () {
    const store = yield* Memory.makeStore<StockCost.CostId, StockCost.StockCost>();
    const repository = Memory.repository(store, entity);
    return StockCostRepository.of({
      ...repository,
      ...(yield* claiming(StockCost.ENTITY, keyOf, repository)),
    });
  }),
);
