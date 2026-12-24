/**
 * The persistence port for returns, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * returns through the `SalesReturns` service.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Entity from "../Entity.js";
import * as Memory from "../Memory.js";
import type * as Query from "../Query.js";
import type { PortOf } from "../internal/service.js";
import * as SalesReturn from "./SalesReturn.js";

/** Which returns to find: those that meet every condition given. */
export type SalesReturnQuery = Query.Query<SalesReturn.SalesReturn>;

/** A return as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Entity.make(SalesReturn.ENTITY, SalesReturn.SalesReturn);

/** What a repository of returns does. */
export type Port = PortOf<typeof entity>;

/** The persistence port for returns, scoped to the current tenant. */
export class SalesReturnRepository extends Context.Service<SalesReturnRepository, Port>()(
  "@effect-biz/sales/SalesReturnRepository/SalesReturnRepository",
) {}

/**
 * An in-memory repository of returns, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as SalesReturnRepository from "@thomasfosterau/effect-biz/sales/SalesReturnRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* SalesReturnRepository.SalesReturnRepository;
 *   return (yield* repository.find({ eq: { status: "approved" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(SalesReturnRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<SalesReturnRepository> = Layer.effect(
  SalesReturnRepository,
  Effect.map(Memory.makeStore<SalesReturn.SalesReturnId, SalesReturn.SalesReturn>(), (store) =>
    SalesReturnRepository.of(Memory.repository(store, entity, { searchable: ["number"] })),
  ),
);
