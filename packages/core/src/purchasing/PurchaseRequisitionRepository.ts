/**
 * The persistence port for requisitions, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * requisitions through the module's services.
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
import * as Document from "./Document.js";
import { findIn, holds, type PortOf } from "../internal/service.js";
import * as PurchaseRequisition from "./PurchaseRequisition.js";

/** Which requisitions to find: those that meet every condition given. */
export interface PurchaseRequisitionQuery extends Query.Query<PurchaseRequisition.PurchaseRequisition> {
  /** Any of these asked. */
  readonly requesterIds?: ReadonlyArray<string>;
  /** Any of these needs it, supplies a line, or receives one. */
  readonly partyIds?: ReadonlyArray<string>;
}

/** Whether a requisition meets the conditions that a `Query` does not have. */
export const matches = (
  { requester, requestedForId, deliverTo, lines }: PurchaseRequisition.PurchaseRequisition,
  { requesterIds, partyIds }: PurchaseRequisitionQuery,
): boolean =>
  holds(Option.fromUndefinedOr(requesterIds), Arr.contains(requester.id)) &&
  holds(Option.fromUndefinedOr(partyIds), (ids) =>
    Arr.some(
      Arr.getSomes([
        requestedForId,
        Document.receiverOf(deliverTo),
        ...Arr.flatMap(lines, (line) => [line.supplierId, Document.receiverOf(line.deliverTo)]),
      ]),
      (id) => Arr.contains<string>(ids, id),
    ),
  );

/** A requisition as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Entity.make(
  PurchaseRequisition.ENTITY,
  PurchaseRequisition.PurchaseRequisition,
);

/** What a repository of requisitions does. */
export interface Port extends Omit<PortOf<typeof entity>, "find"> {
  /** One page of the tenant's that match. `search` looks in the number. */
  readonly find: (
    query: PurchaseRequisitionQuery,
    request?: Page.Request,
  ) => ReturnType<
    Repository.Port<
      PurchaseRequisition.PurchaseRequisition,
      PurchaseRequisition.PurchaseRequisitionId
    >["find"]
  >;
}

/** The persistence port for requisitions, scoped to the current tenant. */
export class PurchaseRequisitionRepository extends Context.Service<
  PurchaseRequisitionRepository,
  Port
>()("@effect-biz/purchasing/PurchaseRequisitionRepository/PurchaseRequisitionRepository") {}

/**
 * An in-memory repository of requisitions, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as PurchaseRequisitionRepository from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitionRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* PurchaseRequisitionRepository.PurchaseRequisitionRepository;
 *   return (yield* repository.find({ eq: { status: "draft" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(PurchaseRequisitionRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<PurchaseRequisitionRepository> = Layer.effect(
  PurchaseRequisitionRepository,
  Effect.map(
    Memory.makeStore<
      PurchaseRequisition.PurchaseRequisitionId,
      PurchaseRequisition.PurchaseRequisition
    >(),
    (store) =>
      PurchaseRequisitionRepository.of({
        ...Memory.repository(store, entity),
        find: findIn(store, matches, { searchable: ["number"] }),
      }),
  ),
);
