/** What invoicing and crediting do to an order. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as Audit from "../../Audit.js";
import * as BizError from "../../BizError.js";
import * as Money from "../../Money.js";
import type * as Rounding from "../../Rounding.js";
import * as SalesOrder from "../SalesOrder.js";
import * as SalesOrderEvent from "../SalesOrderEvent.js";
import { shareOf } from "./amounts.js";
import * as Invoicing from "./invoicing.js";
import * as Orders from "./orders.js";
import { type Decided, happened } from "../../internal/service.js";
import { violation } from "./service.js";

type Order = SalesOrder.SalesOrder;

/** What of an order to invoice: all that may be, or the quantities asked for. */
export const chargesFor = (
  order: Order,
  wanted: Option.Option<ReadonlyArray<SalesOrder.LineQuantity>>,
  mode: Rounding.RoundingMode,
): Result.Result<ReadonlyArray<SalesOrder.Charge>, BizError.BusinessRuleViolation> => {
  const open = Invoicing.invoiceable(order, mode);
  if (Option.isNone(wanted)) return Result.succeed(open);
  const isTooMuch = Array.some(wanted.value, ({ lineId }) =>
    BigDecimal.isGreaterThan(
      Orders.quantityOf(wanted.value, lineId),
      Orders.quantityOf(open, lineId),
    ),
  );
  if (isTooMuch) {
    return Result.fail(violation("not-invoiceable", "Less than that may be invoiced now"));
  }
  return Result.succeed(
    Array.flatMap(open, (charge) => {
      const quantity = Orders.quantityOf(wanted.value, charge.lineId);
      return BigDecimal.isPositive(quantity)
        ? [{ ...charge, quantity, amount: shareOf(charge.amount, quantity, charge.quantity, mode) }]
        : [];
    }),
  );
};

/** An order that finance is asked to invoice some of. */
export const requested = (
  order: Order,
  charges: ReadonlyArray<SalesOrder.Charge>,
  id: SalesOrder.InvoiceRequestId,
  stamp: Audit.Stamp,
): Decided<Order> =>
  Orders.decided(
    order,
    {
      invoiceRequests: [
        ...order.invoiceRequests,
        { id, status: "requested", requested: stamp, charges, reference: Option.none() },
      ],
    },
    (next) => [
      happened(SalesOrderEvent.InvoiceRequested, {
        ...SalesOrderEvent.chargedOf(next, charges),
        requestId: id,
      }),
    ],
  );

/** An order whose request finance has answered: with an invoice, or not at all. */
export const answered = (
  order: Order,
  id: SalesOrder.InvoiceRequestId,
  answer: Option.Option<string>,
): Result.Result<Decided<Order>, BizError.NotFound | BizError.InvalidTransition> =>
  Result.gen(function* () {
    const request = yield* Result.fromOption(
      Array.findFirst(order.invoiceRequests, (each) => each.id === id),
      () => new BizError.NotFound({ entity: "SalesInvoiceRequest", id }),
    );
    const status = Option.isSome(answer) ? ("invoiced" as const) : ("withdrawn" as const);
    const isTheSame =
      request.status === status &&
      Option.getOrElse(request.reference, () => "") === Option.getOrElse(answer, () => "");
    if (isTheSame) return { next: order, events: [] };
    if (request.status !== "requested") {
      return yield* Result.fail(
        new BizError.InvalidTransition({
          entity: "SalesInvoiceRequest",
          id,
          from: request.status,
          command: status === "invoiced" ? "record-invoiced" : "withdraw",
        }),
      );
    }

    const invoiceRequests = Array.map(order.invoiceRequests, (each) =>
      each.id === id ? { ...each, status, reference: answer } : each,
    );
    return Orders.decided(order, { invoiceRequests }, (next) => [
      Option.match(answer, {
        onNone: () =>
          happened(SalesOrderEvent.InvoiceWithdrawn, {
            ...SalesOrderEvent.payloadOf(next),
            requestId: id,
          }),
        onSome: (reference) =>
          happened(SalesOrderEvent.Invoiced, {
            ...SalesOrderEvent.chargedOf(next, request.charges),
            requestId: id,
            reference,
          }),
      }),
    ]);
  });

/**
 * An order with a credit for some of what was invoiced of it. A credit whose
 * reference it has already changes nothing.
 */
export const credited = (
  order: Order,
  credit: SalesOrder.Credit,
): Result.Result<Decided<Order>, BizError.BusinessRuleViolation> => {
  if (Array.some(order.credits, ({ reference }) => reference === credit.reference)) {
    return Result.succeed({ next: order, events: [] });
  }
  const isTooMuch = Array.some(credit.charges, ({ lineId, amount }) => {
    const committed = Invoicing.committedOf(order, lineId);
    const charges = Array.filter(credit.charges, (each) => each.lineId === lineId);
    const total = BigDecimal.sumAll(Array.map(charges, (each) => each.amount.amount));
    return (
      amount.currency !== order.currency ||
      BigDecimal.isGreaterThan(total, committed.amount) ||
      BigDecimal.isGreaterThan(Orders.quantityOf(charges, lineId), committed.quantity)
    );
  });
  return isTooMuch
    ? Result.fail(violation("credit-too-large", "Less than that was invoiced"))
    : Result.succeed(
        Orders.decided(order, { credits: [...order.credits, credit] }, (next) => [
          happened(SalesOrderEvent.Credited, {
            ...SalesOrderEvent.chargedOf(next, credit.charges),
            reference: credit.reference,
          }),
        ]),
      );
};

/** What some charges come to. */
export const chargedTotal = (
  order: Pick<Order, "currency">,
  charges: ReadonlyArray<SalesOrder.Charge>,
): Money.Money =>
  Money.make(BigDecimal.sumAll(Array.map(charges, ({ amount }) => amount.amount)), order.currency);
