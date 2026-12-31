/**
 * The persistence port for quotations, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * quotations through the `Quotations` service.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Entity from "../Entity.js";
import * as Memory from "../Memory.js";
import type * as Page from "../Page.js";
import type * as Party from "../party/Party.js";
import type * as Query from "../Query.js";
import type * as Repository from "../Repository.js";
import { findIn, holds, isAmong, type PortOf } from "../internal/service.js";
import { partiesOf } from "./internal/service.js";
import * as Quotation from "./Quotation.js";

/** Which quotations to find: those that meet every condition given. */
export interface QuotationQuery extends Query.Query<Quotation.Quotation> {
  /** Any of these is the customer, the contact, or who pays or receives it. */
  readonly partyIds?: ReadonlyArray<Party.PartyId>;
  /** Any of these sells it. */
  readonly salesRepIds?: ReadonlyArray<Party.PartyId>;
  /** It came of any of these opportunities. */
  readonly opportunityIds?: ReadonlyArray<string>;
}

/** Whether a quotation meets the conditions that a `Query` does not have. */
export const matches = (
  quotation: Quotation.Quotation,
  { partyIds, salesRepIds, opportunityIds }: QuotationQuery,
): boolean =>
  holds(Option.fromUndefinedOr(partyIds), (ids) =>
    Array.some(partiesOf(quotation), (id) => Array.contains(ids, id)),
  ) &&
  holds(Option.fromUndefinedOr(salesRepIds), isAmong(quotation.salesRepId)) &&
  holds(Option.fromUndefinedOr(opportunityIds), isAmong(quotation.opportunityId));

/** A quotation as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Entity.make(Quotation.ENTITY, Quotation.Quotation);

/** What a repository of quotations does. */
export interface Port extends Omit<PortOf<typeof entity>, "find"> {
  /** One page of the tenant's that match. `search` looks in the number. */
  readonly find: (
    query: QuotationQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<Quotation.Quotation, Quotation.QuotationId>["find"]>;
}

/** The persistence port for quotations, scoped to the current tenant. */
export class QuotationRepository extends Context.Service<QuotationRepository, Port>()(
  "@effect-biz/sales/QuotationRepository/QuotationRepository",
) {}

/**
 * An in-memory repository of quotations, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as QuotationRepository from "@thomasfosterau/effect-biz/sales/QuotationRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* QuotationRepository.QuotationRepository;
 *   return (yield* repository.find({ eq: { status: "sent" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(QuotationRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<QuotationRepository> = Layer.effect(
  QuotationRepository,
  Effect.map(Memory.makeStore<Quotation.QuotationId, Quotation.Quotation>(), (store) =>
    QuotationRepository.of({
      ...Memory.repository(store, entity),
      find: findIn(store, matches, { searchable: ["number"] }),
    }),
  ),
);
