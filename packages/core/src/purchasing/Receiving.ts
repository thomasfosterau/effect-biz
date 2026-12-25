/**
 * The receiving service: what arrives of purchase orders, what is billed of
 * them, and what finance matches the two by.
 *
 * Goods that inventory receives, and bills that finance has, are recorded by
 * the provider's subscribers. These commands are for
 * the rest: services and anything else that is not kept in stock, a
 * supplier's word that they shipped to a customer, and a host without those
 * modules.
 *
 * See {@link Receiving} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Provider from "../Provider.js";
import * as MatchData from "./MatchData.js";
import * as PurchaseOrder from "./PurchaseOrder.js";
import * as PurchaseOrders from "./PurchaseOrders.js";
import * as PurchaseRequisitions from "./PurchaseRequisitions.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

const verbs = ["receive", "confirm-shipment", "inspect", "record-bill", "match", "report"] as const;

/** What a caller may do with what arrives and is billed. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `PurchaseOrder::"<id>"` or
 * `PurchaseOrder::"*"`, for the host's `AuthorizationModel`. They are apart
 * from those of `./PurchaseOrders`, so that whoever orders need not be able
 * to say that it came.
 */
export const actions: Authorization.Catalogue<"purchase-receiving", Verb> = Authorization.catalogue(
  { resource: "purchase-receiving", entityType: PurchaseOrder.ENTITY, verbs },
);

type Id = PurchaseOrder.PurchaseOrderId;

type Changed = Effect.Effect<
  PurchaseOrder.PurchaseOrder,
  PurchaseOrders.ChangeError,
  Parties.CallContext
>;

/**
 * The receiving service's shape. A command given a `version` refuses any
 * other, and one whose `reference` was recorded already changes nothing.
 */
export interface Service {
  /**
   * Records what arrived: accepted, held to be inspected, or rejected with a
   * reason. More than was ordered is refused (`purchasing.more-than-ordered`).
   * What was rejected may arrive again.
   */
  readonly receive: (id: Id, input: PurchaseOrder.ReceiveInput, version?: number) => Changed;
  /**
   * Records what the supplier shipped straight to the customer;
   * the provider's subscriber takes it to the sales order.
   */
  readonly confirmShipment: (
    id: Id,
    input: PurchaseOrder.ReceiveInput,
    version?: number,
  ) => Changed;
  /** Accepts or rejects what is held (`purchasing.more-than-held`). */
  readonly inspect: (id: Id, input: PurchaseOrder.ReceiveInput, version?: number) => Changed;
  /**
   * Records a bill of the supplier's, or a credit note. More than was accepted
   * is recorded too, and said in `purchasing.order.over-billed`.
   */
  readonly recordBill: (id: Id, input: PurchaseOrder.BillInput, version?: number) => Changed;
  /** What to match a bill for the order against. */
  readonly matchData: (
    id: Id,
  ) => Effect.Effect<
    MatchData.MatchData,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the orders that something was accepted of and not billed. */
  readonly receivedNotBilled: (
    query?: MatchData.UnbilledQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<MatchData.Unbilled>,
    PurchaseRequisitions.FindError | BizError.NotFound,
    Parties.CallContext
  >;
}

/**
 * The {@link Receiving} service.
 *
 * @example
 * ```ts
 * import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
 *
 * console.log(Receiving.actions.action("receive")); // "purchase-receiving:receive"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Receiving extends Context.Service<Receiving, Service>()(
  "@effect-biz/purchasing/Receiving/Receiving",
) {}

/** What a provider writes of {@link Receiving}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      receive: Effect.fn("Receiving.receive")(function* (id, raw, version) {
        const input = yield* validated(PurchaseOrder.ReceiveInput, raw);
        yield* authorize("receive", id);
        return yield* provider.receive(id, input, version);
      }),
      confirmShipment: Effect.fn("Receiving.confirmShipment")(function* (id, raw, version) {
        const input = yield* validated(PurchaseOrder.ReceiveInput, raw);
        yield* authorize("confirm-shipment", id);
        return yield* provider.confirmShipment(id, input, version);
      }),
      inspect: Effect.fn("Receiving.inspect")(function* (id, raw, version) {
        const input = yield* validated(PurchaseOrder.ReceiveInput, raw);
        yield* authorize("inspect", id);
        return yield* provider.inspect(id, input, version);
      }),
      recordBill: Effect.fn("Receiving.recordBill")(function* (id, raw, version) {
        const input = yield* validated(PurchaseOrder.BillInput, raw);
        yield* authorize("record-bill", id);
        return yield* provider.recordBill(id, input, version);
      }),
      matchData: Effect.fn("Receiving.matchData")(function* (id) {
        yield* authorize("match", id);
        return yield* provider.matchData(id);
      }),
      receivedNotBilled: Effect.fn("Receiving.receivedNotBilled")(function* (raw = {}, request) {
        const input = yield* validated(MatchData.UnbilledQuery, raw);
        yield* authorize("report", "*");
        return yield* provider.receivedNotBilled(input, request);
      }),
    };
  });
