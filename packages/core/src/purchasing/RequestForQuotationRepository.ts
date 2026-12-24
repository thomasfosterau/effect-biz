/**
 * The persistence port for requests for quotation, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * requests for quotation through the module's services.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Entity from "../Entity.js";
import * as Memory from "../Memory.js";
import type * as Page from "../Page.js";
import type * as Query from "../Query.js";
import type * as Repository from "../Repository.js";
import { findIn, holds, type PortOf } from "../internal/service.js";
import * as RequestForQuotation from "./RequestForQuotation.js";

/** Which requests to find: those that meet every condition given. */
export interface RequestForQuotationQuery extends Query.Query<RequestForQuotation.RequestForQuotation> {
  /** Any of these suppliers was asked. */
  readonly supplierIds?: ReadonlyArray<string>;
}

/** Whether a request meets the conditions that a `Query` does not have. */
export const matches = (
  request: RequestForQuotation.RequestForQuotation,
  { supplierIds }: RequestForQuotationQuery,
): boolean =>
  holds(Option.fromUndefinedOr(supplierIds), (ids) =>
    Arr.some(request.supplierIds, (id) => Arr.contains(ids, id)),
  );

/** A request for quotation as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Entity.make(
  RequestForQuotation.ENTITY,
  RequestForQuotation.RequestForQuotation,
);

/** What a repository of requests for quotation does. */
export interface Port extends Omit<PortOf<typeof entity>, "find"> {
  /** One page of the tenant's that match. `search` looks in the number. */
  readonly find: (
    query: RequestForQuotationQuery,
    request?: Page.Request,
  ) => ReturnType<
    Repository.Port<
      RequestForQuotation.RequestForQuotation,
      RequestForQuotation.RequestForQuotationId
    >["find"]
  >;
}

/** The persistence port for requests for quotation, scoped to the current tenant. */
export class RequestForQuotationRepository extends Context.Service<
  RequestForQuotationRepository,
  Port
>()("@effect-biz/purchasing/RequestForQuotationRepository/RequestForQuotationRepository") {}

/**
 * An in-memory repository of requests for quotation, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as RequestForQuotationRepository from "@thomasfosterau/effect-biz/purchasing/RequestForQuotationRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* RequestForQuotationRepository.RequestForQuotationRepository;
 *   return (yield* repository.find({ eq: { status: "draft" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(RequestForQuotationRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<RequestForQuotationRepository> = Layer.effect(
  RequestForQuotationRepository,
  Effect.map(
    Memory.makeStore<
      RequestForQuotation.RequestForQuotationId,
      RequestForQuotation.RequestForQuotation
    >(),
    (store) =>
      RequestForQuotationRepository.of({
        ...Memory.repository(store, entity),
        find: findIn(store, matches, { searchable: ["number"] }),
      }),
  ),
);
