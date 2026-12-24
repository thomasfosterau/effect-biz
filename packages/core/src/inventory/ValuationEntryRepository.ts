/**
 * The persistence port for valuation entries, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * valuation entries through the module's services.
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
import { findIn, holds, isAmong, type PortOf } from "../internal/service.js";
import * as Memory from "../Memory.js";
import type * as Page from "../Page.js";
import type * as Query from "../Query.js";
import type * as Repository from "../Repository.js";
import * as ValuationEntry from "./ValuationEntry.js";

/** Valuation entries as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(ValuationEntry.ENTITY, ValuationEntry.ValuationEntry);

/** Which valuation entries to find: those that meet every condition given. */
export interface ValuationEntryQuery extends Query.Query<ValuationEntry.ValuationEntry> {
  /** They are of one of these moves. */
  readonly moveIds?: ReadonlyArray<string>;
}

/** Whether one meets the conditions that a `Query` does not have. */
export const matches = (row: ValuationEntry.ValuationEntry, query: ValuationEntryQuery): boolean =>
  holds(Option.fromUndefinedOr(query.moveIds), isAmong(row.moveId));

/** What a repository of valuation entries does; none is ever changed. */
export interface Port extends Omit<
  PortOf<typeof entity>,
  "find" | "update" | "archive" | "restore" | "execute"
> {
  /** One page of the tenant's that match. */
  readonly find: (
    query: ValuationEntryQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<ValuationEntry.ValuationEntry, ValuationEntry.EntryId>["find"]>;
}

/** The persistence port for valuation entries, scoped to the current tenant. */
export class ValuationEntryRepository extends Context.Service<ValuationEntryRepository, Port>()(
  "@effect-biz/inventory/ValuationEntryRepository/ValuationEntryRepository",
) {}

/**
 * An in-memory repository of valuation entries, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as ValuationEntryRepository from "@thomasfosterau/effect-biz/inventory/ValuationEntryRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* ValuationEntryRepository.ValuationEntryRepository;
 *   return (yield* repository.find({ eq: { kind: "in" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(ValuationEntryRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<ValuationEntryRepository> = Layer.effect(
  ValuationEntryRepository,
  Effect.map(Memory.makeStore<ValuationEntry.EntryId, ValuationEntry.ValuationEntry>(), (store) =>
    ValuationEntryRepository.of({
      ...Memory.repository(store, entity),
      find: findIn(store, matches, { searchable: [] }),
    }),
  ),
);
