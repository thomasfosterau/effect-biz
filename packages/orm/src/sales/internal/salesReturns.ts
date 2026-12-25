/** What `SalesReturns` does, over the stores. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as ApprovalGate from "@thomasfosterau/effect-biz/sales/ApprovalGate";
import {
  type Decided,
  expecting,
  fieldsOf,
  happened,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Line from "@thomasfosterau/effect-biz/sales/Line";
import {
  Billing,
  Documents,
  Orders,
  Returns,
  violation,
} from "@thomasfosterau/effect-biz/sales/ProviderInternal";
import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import * as Writing from "./orderWriting.js";
import * as ReturnWriting from "./returnWriting.js";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesReturn from "@thomasfosterau/effect-biz/sales/SalesReturn";
import * as SalesReturnEvent from "@thomasfosterau/effect-biz/sales/SalesReturnEvent";
import * as SalesSettings from "@thomasfosterau/effect-biz/sales/SalesSettings";

const dependencies = Effect.all(
  {
    returns: ReturnWriting.changingReturns,
    writing: Writing.writingOrders,
    numbers: Effect.service(NumberSequence.NumberSequences),
    gate: Effect.service(ApprovalGate.ApprovalGate),
    settings: SalesSettings.SalesSettings,
  },
  { concurrency: 1 },
);

const unchanged = (order: SalesOrder.SalesOrder): Decided<SalesOrder.SalesOrder> => ({
  next: order,
  events: [],
});

const providerOf = ({
  returns: {
    repository,
    store,
    orders: { store: orderStore, companies, unitOfWork },
    change,
  },
  writing: { drafts, open },
  numbers,
  gate,
  settings,
}: Effect.Success<typeof dependencies>): SalesReturns.Implementation => {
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
    const settled = yield* drafts.pricing.settle(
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
    request: Effect.fnUntraced(function* (given) {
      const { orderId, lines: wanted } = given;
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
    get: Effect.fnUntraced(function* (id) {
      return yield* repository.get(id);
    }),
    find: Effect.fnUntraced(function* (query, request) {
      return yield* repository.find(query, request);
    }),
    approve: Effect.fnUntraced(function* (id, version) {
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
    reject: Effect.fnUntraced(function* (id, given, version) {
      const reason = Option.fromUndefinedOr(given);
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
    receive: Effect.fnUntraced(function* (id, input, version) {
      return yield* change(store.load(id, version), ["approved"], "receive", (current, order) =>
        Effect.fromResult(Returns.received(order, current, input)),
      );
    }),
    complete: Effect.fnUntraced(function* (id, input = {}, version) {
      const { restockingFee = settings.restockingFee, reason } = input;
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

/** What a provider writes of `SalesReturns`. */
export const salesReturns = Effect.map(dependencies, providerOf);
