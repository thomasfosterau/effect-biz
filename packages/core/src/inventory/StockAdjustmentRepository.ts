/**
 * The persistence port for adjustments, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * adjustments through the module's services.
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
import * as StockAdjustment from "./StockAdjustment.js";

/** Adjustments as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(StockAdjustment.ENTITY, StockAdjustment.StockAdjustment);

/** What a repository of adjustments does. */
export type Port = PortOf<typeof entity>;

/** The persistence port for adjustments, scoped to the current tenant. */
export class StockAdjustmentRepository extends Context.Service<StockAdjustmentRepository, Port>()(
  "@effect-biz/inventory/StockAdjustmentRepository/StockAdjustmentRepository",
) {}

/**
 * An in-memory repository of adjustments, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as StockAdjustmentRepository from "@thomasfosterau/effect-biz/inventory/StockAdjustmentRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* StockAdjustmentRepository.StockAdjustmentRepository;
 *   return (yield* repository.find({ eq: { status: "submitted" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(StockAdjustmentRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<StockAdjustmentRepository> = Layer.effect(
  StockAdjustmentRepository,
  Effect.map(
    Memory.makeStore<StockAdjustment.AdjustmentId, StockAdjustment.StockAdjustment>(),
    (store) => StockAdjustmentRepository.of({ ...Memory.repository(store, entity) }),
  ),
);
