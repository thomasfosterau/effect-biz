/**
 * The returns service: authorises what customers send back, receives it, and
 * settles it with a credit or a replacement.
 *
 * A return and its order change in one unit of work, so an order never has
 * more coming back than it shipped. What inventory and finance are to do is
 * in `./SalesReturnEvent`.
 *
 * See {@link SalesReturns} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type * as Company from "../Company.js";
import * as Decimal from "../Decimal.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Quantity from "../Quantity.js";
import * as Tenancy from "../Tenancy.js";
import * as UnitOfWork from "../UnitOfWork.js";
import * as ApprovalGate from "./ApprovalGate.js";
import * as Billing from "./internal/billing.js";
import * as Documents from "./internal/documents.js";
import * as Orders from "./internal/orders.js";
import * as Writing from "./internal/orderWriting.js";
import * as Returns from "./internal/returns.js";
import * as ReturnWriting from "./internal/returnWriting.js";
import {
  authorizing,
  type Decided,
  expecting,
  happened,
  todayAt,
  validated,
} from "../internal/service.js";
import { violation } from "./internal/service.js";
import * as Line from "./Line.js";
import * as SalesOrder from "./SalesOrder.js";
import type * as SalesOrders from "./SalesOrders.js";
import * as SalesReturn from "./SalesReturn.js";
import * as SalesReturnEvent from "./SalesReturnEvent.js";
import type * as SalesReturnRepository from "./SalesReturnRepository.js";
import * as SalesSettings from "./SalesSettings.js";
import { fieldsOf } from "../internal/copying.js";

const verbs = ["create", "read", "list", "approve", "reject", "receive", "complete"] as const;

/** What a caller may do with returns. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `SalesReturn::"<id>"` or
 * `SalesReturn::"*"`, for the host's `AuthorizationModel`.
 */
export const actions: Authorization.Catalogue<"sales-return", Verb> = Authorization.catalogue({
  resource: "sales-return",
  entityType: SalesReturn.ENTITY,
  verbs,
});

type Changed = Effect.Effect<SalesReturn.SalesReturn, SalesOrders.ChangeError, Parties.CallContext>;

/** The returns service's shape. A command given a `version` refuses any other. */
export interface Service {
  /**
   * Asks to send back some of an order that shipped, and is not back or on
   * its way (`sales.not-returnable`).
   */
  readonly request: (input: SalesReturn.RequestInput) => Changed;
  /** The one with this id. */
  readonly get: (
    id: SalesReturn.SalesReturnId,
  ) => Effect.Effect<
    SalesReturn.SalesReturn,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: SalesReturnRepository.SalesReturnQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<SalesReturn.SalesReturn>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    Parties.CallContext
  >;
  /** Lets the goods come back, if the `ApprovalGate` agrees (`sales.approval-pending`). */
  readonly approve: (id: SalesReturn.SalesReturnId, version?: number) => Changed;
  /** Refuses a return, unless some of it came back already. */
  readonly reject: (id: SalesReturn.SalesReturnId, reason?: string, version?: number) => Changed;
  /** Records what came back, all at once or in parts (`sales.more-than-authorised`). */
  readonly receive: (
    id: SalesReturn.SalesReturnId,
    input: SalesReturn.ReceiveInput,
    version?: number,
  ) => Changed;
  /**
   * Settles a return that was received. What was invoiced of it is credited,
   * less a restocking fee, and what is to be replaced becomes a draft order
   * that costs nothing.
   */
  readonly complete: (
    id: SalesReturn.SalesReturnId,
    input?: SalesReturn.CompleteInput,
    version?: number,
  ) => Changed;
}

/**
 * The {@link SalesReturns} service.
 *
 * @example
 * ```ts
 * import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
 *
 * console.log(SalesReturns.actions.action("approve")); // "sales-return:approve"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class SalesReturns extends Context.Service<SalesReturns, Service>()(
  "@effect-biz/sales/SalesReturns/SalesReturns",
) {}

const dependencies = Effect.all(
  {
    returns: ReturnWriting.changingReturns,
    writing: Writing.makeWriting,
    numbers: Effect.service(NumberSequence.NumberSequences),
    gate: Effect.service(ApprovalGate.ApprovalGate),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
    settings: SalesSettings.SalesSettings,
  },
  { concurrency: 1 },
);

const Reason = Schema.UndefinedOr(Line.Text);

const unchanged = (order: SalesOrder.SalesOrder): Decided<SalesOrder.SalesOrder> => ({
  next: order,
  events: [],
});

const serviceOf = ({
  returns: {
    repository,
    store,
    orders: { store: orderStore, companies, unitOfWork },
    change,
  },
  writing: { drafts, open },
  numbers,
  gate,
  authorizer,
  settings,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);
  const named = SalesReturnEvent.payloadOf;

  /** Drafts the order that sends some of another again, for nothing. */
  const replace = Effect.fnUntraced(function* (
    order: SalesOrder.SalesOrder,
    company: Company.Company,
    wanted: ReadonlyArray<SalesOrder.LineQuantity>,
    returnId: SalesReturn.SalesReturnId,
  ) {
    const { currency, isTaxInclusive } = order;
    const nothing = Money.make(Decimal.zero, currency);
    const lines = yield* Effect.forEach(
      Array.filter(order.lines, ({ id }) => Array.some(wanted, ({ lineId }) => lineId === id)),
      (line) =>
        Effect.map(
          drafts.generate(Line.LineId),
          (id) =>
            new Line.Line({
              ...fieldsOf(line),
              id,
              quantity: new Quantity.Quantity({
                ...fieldsOf(line.quantity),
                amount: Orders.quantityOf(wanted, line.id),
              }),
              requestedOn: Option.none(),
              unitPrice: nothing,
              gross: nothing,
              discounts: [],
              orderDiscount: nothing,
              total: nothing,
              tax: Option.none(),
              listTotal: Option.none(),
              manualPrice: Option.none(),
              approval: "not-needed",
              isFixed: true,
              steps: [],
            }),
        ),
      { concurrency: 1 },
    );
    const pricedOn = yield* todayAt(company);
    const settled = yield* drafts.drafting.settle(
      company,
      {
        ...fieldsOf(order),
        pricedOn,
        discount: Option.none(),
        isTaxInclusive: Option.some(isTaxInclusive),
        shipTo: order.shipTo.address,
      },
      isTaxInclusive,
      lines,
      Option.none(),
    );
    const id = yield* drafts.generate(SalesOrder.SalesOrderId);
    yield* open(
      { ...fieldsOf(order), ...settled, steps: [], pricedOn, discount: Option.none() },
      {
        shouldShipComplete: order.shouldShipComplete,
        // There is nothing to invoice.
        invoicing: "manual",
        ...(Option.isSome(order.shippingMethod) && { shippingMethod: order.shippingMethod.value }),
      },
      Option.none(),
      { id, returnId: Option.some(returnId) },
    );

    return id;
  });

  return {
    request: Effect.fn("SalesReturns.request")(function* (raw) {
      const { orderId, lines: wanted } = yield* validated(SalesReturn.RequestInput, raw);
      yield* authorize("create", "*");
      const id = yield* drafts.generate(SalesReturn.SalesReturnId);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const order = yield* orderStore.load(orderId);
          yield* expecting(SalesOrder.ENTITY, order, [...Orders.active, "closed"], "return");
          const lines = yield* Effect.forEach(
            wanted,
            ({ lineId, quantity, reason, disposition, note }) =>
              Effect.gen(function* () {
                const line = yield* Documents.lineOf(order, lineId);

                return {
                  id: yield* drafts.generate(SalesReturn.ReturnLineId),
                  lineId,
                  variantId: line.variantId,
                  description: line.description,
                  quantity: new Quantity.Quantity({ ...fieldsOf(line.quantity), amount: quantity }),
                  received: Decimal.zero,
                  reason,
                  disposition,
                  note: Option.fromUndefinedOr(note),
                } satisfies SalesReturn.ReturnLine;
              }),
            { concurrency: 1 },
          );
          const { companyId, customerId } = order;
          return yield* Effect.gen(function* () {
            yield* orderStore.save(
              order,
              unchanged(yield* Effect.fromResult(Returns.expected(order, lines))),
            );
            const next = new SalesReturn.SalesReturn({
              id,
              companyId,
              number: yield* numbers.next(companyId, SalesReturn.documentType),
              orderId,
              customerId,
              status: "requested",
              lines,
              approved: Option.none(),
              closed: Option.none(),
              credit: Option.none(),
              replacementOrderId: Option.none(),
              audit: yield* Audit.created,
            });
            return yield* store.insert({
              next,
              events: [happened(SalesReturnEvent.Requested, named(next))],
            });
          }).pipe(Tenancy.withCompany(companyId));
        }),
      );
    }),
    get: Effect.fn("SalesReturns.get")(function* (id) {
      yield* authorize("read", id);
      return yield* repository.get(id);
    }),
    find: Effect.fn("SalesReturns.find")(function* (query, request) {
      yield* authorize("list", "*");
      return yield* repository.find(query, request);
    }),
    approve: Effect.fn("SalesReturns.approve")(function* (id, version) {
      yield* authorize("approve", id);
      const asked = yield* store.load(id, version);
      yield* expecting(SalesReturn.ENTITY, asked, ["requested"], "approve");
      const order = yield* orderStore.load(asked.orderId);
      const { rounding } = yield* companies.get(asked.companyId);
      const answer = yield* gate.check({
        step: "approve-return",
        entity: SalesReturn.ENTITY,
        id,
        version: asked.audit.version,
        companyId: asked.companyId,
        amount: Returns.valueOf(order, asked.lines, rounding.mode),
      });
      if (answer === "pending") {
        return yield* violation("approval-pending", "The return waits for approval");
      }
      // What was approved is what comes back.
      return yield* change(
        store.load(id, asked.audit.version),
        ["requested"],
        "approve",
        Effect.fnUntraced(function* (current, stored) {
          const stamp = yield* Audit.stamp;

          const next = new SalesReturn.SalesReturn({
            ...fieldsOf(current),
            status: "approved",
            approved: Option.some({ ...stamp, reason: Option.none() }),
          });
          const goods = Returns.goods(stored, next, ({ quantity }) => quantity.amount);
          return {
            order: unchanged(stored),
            returned: { next, events: [happened(SalesReturnEvent.Approved, goods)] },
          };
        }),
      );
    }),
    reject: Effect.fn("SalesReturns.reject")(function* (id, raw, version) {
      const reason = Option.fromUndefinedOr(yield* validated(Reason, raw));
      yield* authorize("reject", id);
      return yield* change(
        store.load(id, version),
        ["requested", "approved"],
        "reject",
        Effect.fnUntraced(function* (current, order) {
          if (!Array.every(current.lines, ({ received }) => BigDecimal.isZero(received))) {
            return yield* violation("already-received", "Some of it came back: settle it instead");
          }
          const next = new SalesReturn.SalesReturn({
            ...fieldsOf(current),
            status: "rejected",
            closed: Option.some({ ...(yield* Audit.stamp), reason }),
          });

          return {
            order: unchanged(Returns.unexpected(order, current.lines)),
            returned: { next, events: [happened(SalesReturnEvent.Rejected, named(next))] },
          };
        }),
      );
    }),
    receive: Effect.fn("SalesReturns.receive")(function* (id, raw, version) {
      const input = yield* validated(SalesReturn.ReceiveInput, raw);
      yield* authorize("receive", id);
      return yield* change(store.load(id, version), ["approved"], "receive", (current, order) =>
        Effect.fromResult(Returns.received(order, current, input)),
      );
    }),
    complete: Effect.fn("SalesReturns.complete")(function* (id, raw = {}, version) {
      const { restockingFee = settings.restockingFee, reason } = yield* validated(
        SalesReturn.CompleteInput,
        raw,
      );
      yield* authorize("complete", id);
      return yield* change(
        store.load(id, version),
        ["received"],
        "complete",
        Effect.fnUntraced(function* (current, order, company) {
          const credit = Returns.creditOf(order, current, restockingFee, company.rounding.mode);
          const replaced = Returns.replacedOf(order, current);
          const replacementOrderId = Array.isReadonlyArrayNonEmpty(replaced)
            ? Option.some(yield* replace(order, company, replaced, id))
            : Option.none<SalesOrder.SalesOrderId>();
          const next = new SalesReturn.SalesReturn({
            ...fieldsOf(current),
            status: "completed",
            closed: Option.some({
              ...(yield* Audit.stamp),
              reason: Option.fromUndefinedOr(reason),
            }),
            credit,
            replacementOrderId,
          });
          const at = yield* DateTime.now;

          const events = [
            ...Array.map(Option.toArray(credit), ({ charges, fee, total }) =>
              happened(SalesReturnEvent.CreditRequested, {
                ...named(next),
                currency: order.currency,
                isTaxInclusive: order.isTaxInclusive,
                lines: charges,
                fee,
                total,
              }),
            ),
            happened(SalesReturnEvent.Completed, { ...named(next), replacementOrderId }),
          ];
          return {
            order: yield* Option.match(credit, {
              onNone: () => Effect.succeed(unchanged(order)),
              onSome: ({ charges }) =>
                Effect.fromResult(Billing.credited(order, { reference: id, at, charges })),
            }),
            returned: { next, events },
          };
        }),
      );
    }),
  };
};

/** The {@link SalesReturns} service's layer. */
export const layer: Layer.Layer<
  SalesReturns,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(SalesReturns, Effect.map(dependencies, serviceOf));
