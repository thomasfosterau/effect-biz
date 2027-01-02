/** What of an order may be invoiced. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Decimal from "../../Decimal.js";
import * as Money from "../../Money.js";
import type * as Rounding from "../../Rounding.js";
import type * as Line from "../Line.js";
import * as SalesOrder from "../SalesOrder.js";
import { atLeastZero, shareOf } from "./amounts.js";

/** How much of something: a quantity in the line's unit, and an amount in the order's currency. */
export interface Extent {
  readonly quantity: BigDecimal.BigDecimal;
  readonly amount: BigDecimal.BigDecimal;
}

const nothing: Extent = { quantity: Decimal.zero, amount: Decimal.zero };

const { subtract, sum } = BigDecimal;

const chargedIn = (
  documents: ReadonlyArray<{ readonly charges: ReadonlyArray<SalesOrder.Charge> }>,
  id: Line.LineId,
): Extent =>
  Array.reduce(
    Array.filter(
      Array.flatMap(documents, ({ charges }) => charges),
      ({ lineId }) => lineId === id,
    ),
    nothing,
    (total, { quantity, amount }) => ({
      quantity: sum(total.quantity, quantity),
      amount: sum(total.amount, amount.amount),
    }),
  );

/** What was invoiced of a line, or is asked to be, less what was credited. */
export const committedOf = (
  { invoiceRequests, credits }: Pick<SalesOrder.SalesOrder, "invoiceRequests" | "credits">,
  id: Line.LineId,
): Extent => {
  const asked = chargedIn(
    Array.filter(invoiceRequests, ({ status }) => status !== "withdrawn"),
    id,
  );
  const credited = chargedIn(credits, id);
  return {
    quantity: subtract(asked.quantity, credited.quantity),
    amount: subtract(asked.amount, credited.amount),
  };
};

/** How much of a line the order's policy lets be invoiced, before returns. */
const reachedOf = (
  { invoicing }: Pick<SalesOrder.SalesOrder, "invoicing">,
  line: SalesOrder.OrderLine,
): BigDecimal.BigDecimal => {
  if (invoicing === "on-shipment") return SalesOrder.fulfilledOf(line);
  return invoicing === "on-delivery"
    ? SalesOrder.progressOf(line, "delivered")
    : line.quantity.amount;
};

const weightOf = (milestones: ReadonlyArray<SalesOrder.Milestone>) =>
  BigDecimal.sumAll(Array.map(milestones, ({ weight }) => weight));

/** What of a line is to be invoiced by now in all, what already was included. */
const dueOf = (
  order: Pick<SalesOrder.SalesOrder, "invoicing" | "milestones">,
  line: SalesOrder.OrderLine,
  mode: Rounding.RoundingMode,
): Extent => {
  const returned = subtract(line.returned, line.exchanged);
  // What was returned may be what was never recorded as delivered.
  const left =
    order.invoicing === "on-delivery" ? SalesOrder.fulfilledOf(line) : reachedOf(order, line);
  const kept = BigDecimal.min(reachedOf(order, line), atLeastZero(subtract(left, returned)));
  if (order.invoicing !== "milestone") {
    return {
      quantity: kept,
      amount: shareOf(line.total, kept, line.quantity.amount, mode).amount,
    };
  }
  const completed = Array.filter(order.milestones, (each) => Option.isSome(each.completed));
  return {
    quantity: Decimal.zero,
    amount: shareOf(
      line.total,
      BigDecimal.multiply(weightOf(completed), kept),
      BigDecimal.multiply(weightOf(order.milestones), line.quantity.amount),
      mode,
    ).amount,
  };
};

const chargeOf = (line: SalesOrder.OrderLine, { quantity, amount }: Extent): SalesOrder.Charge => ({
  lineId: line.id,
  quantity,
  amount: Money.make(amount, line.total.currency),
});

/** What one extent has that another has not. */
const beyond = (left: Extent, right: Extent): Extent => ({
  quantity: atLeastZero(subtract(left.quantity, right.quantity)),
  amount: atLeastZero(subtract(left.amount, right.amount)),
});

/** Whether there is anything to it. */
export const isSome = ({
  quantity,
  amount,
}: Pick<Extent, "quantity"> & { readonly amount: BigDecimal.BigDecimal }): boolean =>
  BigDecimal.isPositive(quantity) || BigDecimal.isPositive(amount);

/** What of each line may be invoiced now. */
export const invoiceable = (
  order: SalesOrder.SalesOrder,
  mode: Rounding.RoundingMode,
): ReadonlyArray<SalesOrder.Charge> =>
  Array.flatMap(order.lines, (line) => {
    const left = beyond(dueOf(order, line, mode), committedOf(order, line.id));
    return isSome(left) ? [chargeOf(line, left)] : [];
  });

/** What was invoiced of a line that is no longer to be, which is to be credited. */
export const creditable = (
  order: SalesOrder.SalesOrder,
  line: SalesOrder.OrderLine,
  mode: Rounding.RoundingMode,
): SalesOrder.Charge =>
  chargeOf(line, beyond(committedOf(order, line.id), dueOf(order, line, mode)));

/**
 * Whether all of an order's price was invoiced, but for what came back,
 * whatever its policy lets be invoiced by now.
 */
export const isAllInvoiced = (
  order: Pick<SalesOrder.SalesOrder, "lines" | "milestones" | "invoiceRequests" | "credits">,
): boolean =>
  Array.every(order.invoiceRequests, ({ status }) => status !== "requested") &&
  Array.every(order.lines, (line) => {
    // Rounded down, as a cent that only rounding makes is not left to invoice.
    const due = dueOf({ ...order, invoicing: "on-order" }, line, "floor");
    return !BigDecimal.isPositive(beyond(due, committedOf(order, line.id)).amount);
  });

/** What of an order is still to be invoiced, in the company's base currency. */
export const uninvoicedOf = (
  order: Pick<SalesOrder.SalesOrder, "lines" | "totals" | "invoiceRequests" | "credits">,
  mode: Rounding.RoundingMode,
): Money.Money => {
  const invoiced = BigDecimal.sumAll(
    Array.map(order.lines, ({ id }) => committedOf(order, id).amount),
  );
  const { total, basePayable } = order.totals;
  return shareOf(basePayable, atLeastZero(subtract(total.amount, invoiced)), total.amount, mode);
};
