/**
 * The persistence port for suggestions, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * suggestions through the module's services.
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
import * as Memory from "../Memory.js";
import type * as Page from "../Page.js";
import type * as Query from "../Query.js";
import type * as Repository from "../Repository.js";
import { findIn, holds, isAmong, type PortOf } from "../internal/service.js";
import * as Suggestion from "./Suggestion.js";

/** Which suggestions to find: those that meet every condition given. */
export interface SuggestionQuery extends Query.Query<Suggestion.Suggestion> {
  /** Any of these is to supply it. */
  readonly supplierIds?: ReadonlyArray<string>;
}

/** Whether a suggestion meets the conditions that a `Query` does not have. */
export const matches = (
  { supplierId }: Suggestion.Suggestion,
  { supplierIds }: SuggestionQuery,
): boolean => holds(Option.fromUndefinedOr(supplierIds), isAmong(supplierId));

/** A suggestion as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Entity.make(Suggestion.ENTITY, Suggestion.Suggestion);

/** What a repository of suggestions does. */
export interface Port extends Omit<PortOf<typeof entity>, "find"> {
  /** One page of the tenant's that match. */
  readonly find: (
    query: SuggestionQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<Suggestion.Suggestion, Suggestion.SuggestionId>["find"]>;
}

/** The persistence port for suggestions, scoped to the current tenant. */
export class SuggestionRepository extends Context.Service<SuggestionRepository, Port>()(
  "@effect-biz/purchasing/SuggestionRepository/SuggestionRepository",
) {}

/**
 * An in-memory repository of suggestions, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as SuggestionRepository from "@thomasfosterau/effect-biz/purchasing/SuggestionRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* SuggestionRepository.SuggestionRepository;
 *   return (yield* repository.find({ eq: { status: "open" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(SuggestionRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<SuggestionRepository> = Layer.effect(
  SuggestionRepository,
  Effect.map(Memory.makeStore<Suggestion.SuggestionId, Suggestion.Suggestion>(), (store) =>
    SuggestionRepository.of({
      ...Memory.repository(store, entity),
      find: findIn(store, matches, { searchable: [] }),
    }),
  ),
);
