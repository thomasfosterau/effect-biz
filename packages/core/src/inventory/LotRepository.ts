/**
 * The persistence port for lots, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * lots through the module's services.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Entity from "../Entity.js";
import { findIn, holds, type PortOf } from "../internal/service.js";
import * as Memory from "../Memory.js";
import type * as Page from "../Page.js";
import type * as Query from "../Query.js";
import type * as Repository from "../Repository.js";
import { claiming } from "../internal/claiming.js";
import * as Lot from "./Lot.js";

/** Lots as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(Lot.ENTITY, Lot.Lot);

/** Which lots to find: those that meet every condition given. */
export interface LotQuery extends Query.Query<Lot.Lot> {
  /** They expire by this day. */
  readonly expiresBy?: string;
}

/** Whether one meets the conditions that a `Query` does not have. */
export const matches = (row: Lot.Lot, query: LotQuery): boolean =>
  holds(Option.fromUndefinedOr(query.expiresBy), (day) =>
    Option.exists(row.expiresOn, (on) => on <= day),
  );

/** What a repository of lots does. */
export interface Port extends Omit<PortOf<typeof entity>, "find"> {
  /** One page of the tenant's that match. */
  readonly find: (
    query: LotQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<Lot.Lot, Lot.LotId>["find"]>;
}

/** No two lots of a variant have one code. */
const keyOf = ({ companyId, variantId, code }: Lot.Lot): string =>
  `${companyId}/${variantId}/${code}`;

/** The persistence port for lots, scoped to the current tenant. */
export class LotRepository extends Context.Service<LotRepository, Port>()(
  "@effect-biz/inventory/LotRepository/LotRepository",
) {}

/**
 * An in-memory repository of lots, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as LotRepository from "@thomasfosterau/effect-biz/inventory/LotRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* LotRepository.LotRepository;
 *   return (yield* repository.find({ eq: { kind: "serial" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(LotRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<LotRepository> = Layer.effect(
  LotRepository,
  Effect.gen(function* () {
    const store = yield* Memory.makeStore<Lot.LotId, Lot.Lot>();
    const repository = Memory.repository(store, entity);
    return LotRepository.of({
      ...repository,
      ...(yield* claiming(Lot.ENTITY, keyOf, repository)),
      find: findIn(store, matches, { searchable: [] }),
    });
  }),
);
