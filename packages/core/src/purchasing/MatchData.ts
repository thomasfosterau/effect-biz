/**
 * What finance matches a supplier's bill against: what was ordered, what came
 * and what was billed already. How far a bill may be off is finance's to say.
 *
 * See {@link outstandingOf} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Currency from "../Currency.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import * as Quantity from "../Quantity.js";
import * as Rounding from "../Rounding.js";
import * as Tenancy from "../Tenancy.js";
import { atLeastZero, netPriceOf, shareOf, totalOf } from "./internal/amounts.js";
import { isOverBilled } from "./internal/orders.js";
import { fieldsOf } from "../internal/copying.js";
import * as PurchaseOrder from "./PurchaseOrder.js";

const line = PurchaseOrder.OrderLine.fields;

/** What there is to match of one line. Every amount is counted in the line's unit. */
export const MatchLine = Schema.Struct({
  /** The line. */
  lineId: PurchaseOrder.LineId,
  /** How it arrives: `goods` are kept in stock. */
  kind: line.kind,
  /** The variant. */
  variantId: line.variantId,
  /** What it is. */
  description: line.description,
  /** What is ordered, less what was cancelled. */
  ordered: Quantity.NonNegativeQuantity,
  /** What was accepted. */
  received: line.received,
  /** What arrived, and waits to be inspected. */
  held: line.held,
  /** What was rejected. */
  rejected: line.rejected,
  /** What was billed, less what was credited. */
  billed: line.billed,
  /** How much of that was billed in the system that the order was brought in from, if any was. */
  billedBefore: Schema.optionalKey(line.received),
  /** What that came to. */
  billedAmount: line.billedAmount,
  /** What was accepted and is not billed. */
  toBill: line.received,
  /** What one costs, without the discount. */
  unitPrice: line.unitPrice,
  /** The discount. */
  discount: line.discount,
  /** What one costs with the discount off, exactly. */
  netPrice: Money.Money,
  /** What bringing all of it costs. */
  freight: line.freight,
  /** The code of how it is taxed. */
  taxCategory: line.taxCategory,
  /** What else its figures are told apart by, such as a cost centre or a project. */
  dimensions: line.dimensions,
  /** Whether more was billed than accepted. */
  isOverBilled: Schema.Boolean,
});

/** What there is to match of one line. */
export type MatchLine = typeof MatchLine.Type;

const order = {
  /** The order. */
  orderId: PurchaseOrder.PurchaseOrderId,
  /** Its number. */
  number: NumberSequence.DocumentNumber,
  /** The company that buys. */
  companyId: Tenancy.CompanyId,
  /** The supplier. */
  supplierId: Party.PartyId,
  /** The currency of every price. */
  currency: Currency.CurrencyCode,
};

/** What there is to match of an order. */
export const MatchData = Schema.Struct({
  ...order,
  /** Where the order is in its life. */
  status: PurchaseOrder.Status,
  /** Its lines. */
  lines: Schema.Array(MatchLine),
  /** Whether more was billed of any line than accepted. */
  isOverBilled: Schema.Boolean,
});

/** What there is to match of an order. */
export type MatchData = typeof MatchData.Type;

/** What was accepted of one line and is not billed. */
export const UnbilledLine = Schema.Struct({
  /** The line. */
  lineId: PurchaseOrder.LineId,
  /** The variant. */
  variantId: line.variantId,
  /** How much. */
  quantity: Quantity.Quantity,
  /** What it comes to, with its share of the freight. */
  amount: Money.Money,
});

/** What was accepted of one line and is not billed. */
export type UnbilledLine = typeof UnbilledLine.Type;

/** What was accepted of an order and is not billed, for finance to accrue. */
export const Unbilled = Schema.Struct({
  ...order,
  /** What came. */
  lines: Schema.Array(UnbilledLine),
  /** What all of it comes to. */
  total: Money.Money,
});

/** What was accepted of an order and is not billed. */
export type Unbilled = typeof Unbilled.Type;

/** Whose goods that are not billed to report. */
export const UnbilledQuery = Schema.Struct({
  /** One company's: every company's of the tenant unless given. */
  companyId: Schema.optionalKey(Tenancy.CompanyId),
  /** One supplier's. */
  supplierId: Schema.optionalKey(Party.PartyId),
});

/** Whose goods that are not billed to report. */
export type UnbilledQuery = typeof UnbilledQuery.Type;

/**
 * How much of a line was accepted and is not billed.
 *
 * @example
 * ```ts
 * import * as BigDecimal from "effect/BigDecimal";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as MatchData from "@thomasfosterau/effect-biz/purchasing/MatchData";
 *
 * const outstanding = MatchData.outstandingOf({
 *   received: Decimal.make("8"),
 *   billed: Decimal.make("5"),
 * });
 * console.log(BigDecimal.format(outstanding)); // "3"
 * ```
 */
export const outstandingOf = ({
  received,
  billed,
}: Pick<PurchaseOrder.OrderLine, "received" | "billed">): BigDecimal.BigDecimal =>
  atLeastZero(BigDecimal.subtract(received, billed));

const named = ({ id, number, companyId, supplierId, currency }: PurchaseOrder.PurchaseOrder) => ({
  orderId: id,
  number,
  companyId,
  supplierId,
  currency,
});

const billedBeforeOf = (each: PurchaseOrder.PurchaseOrder, { id }: PurchaseOrder.OrderLine) => {
  const { billed } = PurchaseOrder.carriedOverOf(each, id);
  return { ...(BigDecimal.isPositive(billed) && { billedBefore: billed }) };
};

/** What there is to match of an order. */
export const of = (each: PurchaseOrder.PurchaseOrder): MatchData => ({
  ...named(each),
  status: each.status,
  lines: Array.map(each.lines, (one) => ({
    ...billedBeforeOf(each, one),
    lineId: one.id,
    kind: one.kind,
    variantId: one.variantId,
    description: one.description,
    ordered: one.quantity,
    received: one.received,
    held: one.held,
    rejected: one.rejected,
    billed: one.billed,
    billedAmount: one.billedAmount,
    toBill: outstandingOf(one),
    unitPrice: one.unitPrice,
    discount: one.discount,
    netPrice: netPriceOf(one),
    freight: one.freight,
    taxCategory: one.taxCategory,
    dimensions: one.dimensions,
    isOverBilled: isOverBilled(one),
  })),
  isOverBilled: Array.some(each.lines, isOverBilled),
});

/** What was accepted of an order and is not billed, rounded to the currency. */
export const unbilledOf = (
  each: PurchaseOrder.PurchaseOrder,
  mode: Rounding.RoundingMode,
): Unbilled => {
  const { currency } = each;
  const policy = new Rounding.RoundingPolicy({ mode, scale: Currency.minorUnits(currency) });
  const lines = Array.map(
    Array.filter(each.lines, (one) => BigDecimal.isPositive(outstandingOf(one))),
    (one) => {
      const outstanding = outstandingOf(one);
      const goods = Money.round(Money.multiply(netPriceOf(one), outstanding), policy);
      const freight = Option.map(one.freight, (all) =>
        shareOf(all, outstanding, BigDecimal.max(one.quantity.amount, one.received), mode),
      );
      return {
        lineId: one.id,
        variantId: one.variantId,
        quantity: new Quantity.Quantity({ ...fieldsOf(one.quantity), amount: outstanding }),
        amount: totalOf(currency, [goods, ...Option.toArray(freight)]),
      };
    },
  );
  return {
    ...named(each),
    lines,
    total: totalOf(
      currency,
      Array.map(lines, ({ amount }) => amount),
    ),
  };
};
