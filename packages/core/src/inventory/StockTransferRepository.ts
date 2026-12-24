/**
 * The persistence port for transfers, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * transfers through the module's services.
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
import * as StockTransfer from "./StockTransfer.js";

/** Transfers as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(StockTransfer.ENTITY, StockTransfer.StockTransfer);

/** What a repository of transfers does. */
export type Port = PortOf<typeof entity>;

/** The persistence port for transfers, scoped to the current tenant. */
export class StockTransferRepository extends Context.Service<StockTransferRepository, Port>()(
  "@effect-biz/inventory/StockTransferRepository/StockTransferRepository",
) {}

/**
 * An in-memory repository of transfers, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as StockTransferRepository from "@thomasfosterau/effect-biz/inventory/StockTransferRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* StockTransferRepository.StockTransferRepository;
 *   return (yield* repository.find({ eq: { status: "in-transit" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(StockTransferRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<StockTransferRepository> = Layer.effect(
  StockTransferRepository,
  Effect.map(Memory.makeStore<StockTransfer.TransferId, StockTransfer.StockTransfer>(), (store) =>
    StockTransferRepository.of({ ...Memory.repository(store, entity) }),
  ),
);
