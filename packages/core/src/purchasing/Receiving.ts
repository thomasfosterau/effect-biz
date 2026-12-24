/**
 * The receiving service: what arrives of purchase orders, what is billed of
 * them, and what finance matches the two by.
 *
 * Goods that inventory receives, and bills that finance has, are recorded by
 * the subscribers that `./PurchasingSubscriber` makes. These commands are for
 * the rest: services and anything else that is not kept in stock, a
 * supplier's word that they shipped to a customer, and a host without those
 * modules.
 *
 * See {@link Receiving} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Orders from "./internal/orders.js";
import { authorizing, expecting, validated } from "../internal/service.js";
import * as Writing from "./internal/writing.js";
import * as MatchData from "./MatchData.js";
import * as PurchaseOrder from "./PurchaseOrder.js";
import type * as PurchaseOrders from "./PurchaseOrders.js";
import type * as PurchaseRequisitions from "./PurchaseRequisitions.js";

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
   * `./DropshipSubscriber` takes it to the sales order.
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

const dependencies = Effect.all(
  { changing: Writing.changing, authorizer: Effect.service(Auth.Authorizer.Authorizer) },
  { concurrency: 1 },
);

const billable = [...Orders.active, "closed"] as const;

const serviceOf = ({
  changing: { orders, orderStore: store, companies, changeOrder: change },
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);

  const record = (
    verb: "receive" | "confirm-shipment" | "inspect",
    kind: PurchaseOrder.ReceiptKind,
  ) =>
    Effect.fnUntraced(function* (id: Id, raw: PurchaseOrder.ReceiveInput, version?: number) {
      const { reference, lines } = yield* validated(PurchaseOrder.ReceiveInput, raw);
      yield* authorize(verb, id);
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* expecting(PurchaseOrder.ENTITY, current, Orders.active, verb);
          const receipt = { kind, reference, lines: Arr.map(lines, Orders.receivedLine) };
          return yield* Effect.fromResult(
            Orders.received(current, receipt, yield* Audit.stamp, true),
          );
        }),
      );
    });

  return {
    receive: Effect.fn("Receiving.receive")(record("receive", "arrived")),
    confirmShipment: Effect.fn("Receiving.confirmShipment")(record("confirm-shipment", "shipped")),
    inspect: Effect.fn("Receiving.inspect")(record("inspect", "inspected")),
    recordBill: Effect.fn("Receiving.recordBill")(function* (id, raw, version) {
      const { kind = "bill", ...input } = yield* validated(PurchaseOrder.BillInput, raw);
      yield* authorize("record-bill", id);
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* expecting(PurchaseOrder.ENTITY, current, billable, "bill");
          const at = yield* DateTime.now;
          return yield* Effect.fromResult(Orders.billed(current, { ...input, kind, at }));
        }),
      );
    }),
    matchData: Effect.fn("Receiving.matchData")(function* (id) {
      yield* authorize("match", id);
      return MatchData.of(yield* orders.get(id));
    }),
    receivedNotBilled: Effect.fn("Receiving.receivedNotBilled")(function* (raw = {}, request) {
      const wanted = yield* validated(MatchData.UnbilledQuery, raw);
      yield* authorize("report", "*");
      const { items, nextCursor } = yield* orders.find(
        { eq: { ...wanted, hasUnbilled: true } },
        request,
      );
      return {
        items: yield* Effect.forEach(
          items,
          (each) =>
            Effect.map(companies.get(each.companyId), ({ rounding }) =>
              MatchData.unbilledOf(each, rounding.mode),
            ),
          { concurrency: 1 },
        ),
        nextCursor,
      };
    }),
  };
};

/** The {@link Receiving} service's layer. */
export const layer: Layer.Layer<
  Receiving,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Receiving, Effect.map(dependencies, serviceOf));
