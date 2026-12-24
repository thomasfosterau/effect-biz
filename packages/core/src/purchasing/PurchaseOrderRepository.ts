/**
 * The persistence port for purchase orders, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * purchase orders through the module's services.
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
import { findIn, holds, isAmong, type PortOf } from "../internal/service.js";
import * as PurchaseOrder from "./PurchaseOrder.js";

/** Which orders to find: those that meet every condition given. */
export interface PurchaseOrderQuery extends Query.Query<PurchaseOrder.PurchaseOrder> {
  /** A line is bought for any of these requisitions. */
  readonly requisitionIds?: ReadonlyArray<string>;
  /** A line is bought for any of these sales orders. */
  readonly salesOrderIds?: ReadonlyArray<string>;
  /** It goes to any of these customers. */
  readonly customerIds?: ReadonlyArray<string>;
}

/** Whether an order meets the conditions that a `Query` does not have. */
export const matches = (
  { lines, deliverTo }: PurchaseOrder.PurchaseOrder,
  { requisitionIds, salesOrderIds, customerIds }: PurchaseOrderQuery,
): boolean =>
  holds(Option.fromUndefinedOr(requisitionIds), (ids) =>
    Arr.some(lines, ({ requisition }) =>
      Option.exists(requisition, ({ requisitionId }) => Arr.contains(ids, requisitionId)),
    ),
  ) &&
  holds(Option.fromUndefinedOr(salesOrderIds), (ids) =>
    Arr.some(lines, ({ sales }) =>
      Option.exists(sales, ({ orderId }) => Arr.contains(ids, orderId)),
    ),
  ) &&
  holds(Option.fromUndefinedOr(customerIds), isAmong(Document.receiverOf(deliverTo)));

/** A purchase order as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Entity.make(PurchaseOrder.ENTITY, PurchaseOrder.PurchaseOrder);

/** What a repository of purchase orders does. */
export interface Port extends Omit<PortOf<typeof entity>, "find"> {
  /** One page of the tenant's that match. `search` looks in the number. */
  readonly find: (
    query: PurchaseOrderQuery,
    request?: Page.Request,
  ) => ReturnType<
    Repository.Port<PurchaseOrder.PurchaseOrder, PurchaseOrder.PurchaseOrderId>["find"]
  >;
}

/** The persistence port for purchase orders, scoped to the current tenant. */
export class PurchaseOrderRepository extends Context.Service<PurchaseOrderRepository, Port>()(
  "@effect-biz/purchasing/PurchaseOrderRepository/PurchaseOrderRepository",
) {}

/**
 * An in-memory repository of purchase orders, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as PurchaseOrderRepository from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* PurchaseOrderRepository.PurchaseOrderRepository;
 *   return (yield* repository.find({ eq: { status: "draft" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(PurchaseOrderRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<PurchaseOrderRepository> = Layer.effect(
  PurchaseOrderRepository,
  Effect.map(
    Memory.makeStore<PurchaseOrder.PurchaseOrderId, PurchaseOrder.PurchaseOrder>(),
    (store) =>
      PurchaseOrderRepository.of({
        ...Memory.repository(store, entity),
        find: findIn(store, matches, { searchable: ["number"] }),
      }),
  ),
);
