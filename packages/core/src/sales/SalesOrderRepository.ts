/**
 * The persistence port for sales orders, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * orders through the `SalesOrders` service.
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
import type * as Quotation from "./Quotation.js";
import * as SalesOrder from "./SalesOrder.js";

/** Which orders to find: those that meet every condition given. */
export interface SalesOrderQuery extends Query.Query<SalesOrder.SalesOrder> {
  /** Any of these is the customer, the contact, or who pays or receives it. */
  readonly partyIds?: ReadonlyArray<Party.PartyId>;
  /** Any of these sells it. */
  readonly salesRepIds?: ReadonlyArray<Party.PartyId>;
  /** It came of any of these opportunities. */
  readonly opportunityIds?: ReadonlyArray<string>;
  /** It was any of these quotations. */
  readonly quotationIds?: ReadonlyArray<Quotation.QuotationId>;
}

/** Whether an order meets the conditions that a `Query` does not have. */
export const matches = (
  order: SalesOrder.SalesOrder,
  { partyIds, salesRepIds, opportunityIds, quotationIds }: SalesOrderQuery,
): boolean =>
  holds(Option.fromUndefinedOr(partyIds), (ids) =>
    Array.some(partiesOf(order), (id) => Array.contains(ids, id)),
  ) &&
  holds(Option.fromUndefinedOr(salesRepIds), isAmong(order.salesRepId)) &&
  holds(Option.fromUndefinedOr(opportunityIds), isAmong(order.opportunityId)) &&
  holds(Option.fromUndefinedOr(quotationIds), isAmong(order.quotationId));

/** A sales order as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Entity.make(SalesOrder.ENTITY, SalesOrder.SalesOrder);

/** What a repository of orders does. */
export interface Port extends Omit<PortOf<typeof entity>, "find"> {
  /** One page of the tenant's that match. `search` looks in the number. */
  readonly find: (
    query: SalesOrderQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<SalesOrder.SalesOrder, SalesOrder.SalesOrderId>["find"]>;
}

/** The persistence port for sales orders, scoped to the current tenant. */
export class SalesOrderRepository extends Context.Service<SalesOrderRepository, Port>()(
  "@effect-biz/sales/SalesOrderRepository/SalesOrderRepository",
) {}

/**
 * An in-memory repository of orders, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as SalesOrderRepository from "@thomasfosterau/effect-biz/sales/SalesOrderRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* SalesOrderRepository.SalesOrderRepository;
 *   return (yield* repository.find({ eq: { status: "on-hold" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(SalesOrderRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<SalesOrderRepository> = Layer.effect(
  SalesOrderRepository,
  Effect.map(Memory.makeStore<SalesOrder.SalesOrderId, SalesOrder.SalesOrder>(), (store) =>
    SalesOrderRepository.of({
      ...Memory.repository(store, entity),
      find: findIn(store, matches, { searchable: ["number"] }),
    }),
  ),
);
