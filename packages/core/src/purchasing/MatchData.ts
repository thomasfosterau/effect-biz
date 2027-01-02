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
import * as Decimal from "../Decimal.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import * as Quantity from "../Quantity.js";
import * as Rounding from "../Rounding.js";
import * as Tenancy from "../Tenancy.js";
import { atLeastZero, netPriceOf, shareOf, totalOf } from "./internal/amounts.js";
import { inUnitOf, isOverBilled, keptOf } from "./internal/orders.js";
import { fieldsOf } from "../internal/copying.js";
import * as Document from "./Document.js";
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
  /** What of the accepted went back to the supplier. */
  returned: line.returned,
  /** What was billed, less what was credited. */
  billed: line.billed,
  /** What that came to. */
  billedAmount: line.billedAmount,
  /** What was accepted, did not go back, and is not billed. */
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
  /** Whether more was billed than accepted and kept: after a return, until it is credited. */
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

/** What a credit note for a return is matched against. */
export const ReturnedOf = Schema.Struct({
  /** The return. */
  returnId: Document.PurchaseReturnId,
  /** What the supplier is to do. */
  resolution: Document.Resolution,
  /** What of each line went back, in the line's own unit. */
  lines: Schema.Array(Schema.Struct({ lineId: PurchaseOrder.LineId, returned: line.returned })),
});

/** What a credit note for a return is matched against. */
export type ReturnedOf = typeof ReturnedOf.Type;

/** What there is to match of an order. */
export const MatchData = Schema.Struct({
  ...order,
  /** Where the order is in its life. */
  status: PurchaseOrder.Status,
  /** Its lines. */
  lines: Schema.Array(MatchLine),
  /** What went back to the supplier, return by return. */
  returns: Schema.Array(ReturnedOf),
  /** Whether more was billed of any line than accepted and kept. */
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
 * How much of a line was accepted, did not go back, and is not billed.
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
  returned = Decimal.zero,
}: Pick<PurchaseOrder.OrderLine, "received" | "billed"> &
  Partial<Pick<PurchaseOrder.OrderLine, "returned">>): BigDecimal.BigDecimal =>
  atLeastZero(BigDecimal.subtract(keptOf({ received, returned }), billed));

const named = ({ id, number, companyId, supplierId, currency }: PurchaseOrder.PurchaseOrder) => ({
  orderId: id,
  number,
  companyId,
  supplierId,
  currency,
});

/** What there is to match of an order. */
export const of = (each: PurchaseOrder.PurchaseOrder): MatchData => ({
  ...named(each),
  status: each.status,
  lines: Array.map(each.lines, (one) => ({
    lineId: one.id,
    kind: one.kind,
    variantId: one.variantId,
    description: one.description,
    ordered: one.quantity,
    received: one.received,
    held: one.held,
    rejected: one.rejected,
    returned: one.returned,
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
  returns: Array.map(
    Option.getOrElse(each.returns, Array.empty<PurchaseOrder.Returned>),
    ({ returnId, resolution, lines }) => ({
      returnId,
      resolution,
      lines: Array.flatMap(each.lines, (one) => {
        const back = Array.filter(lines, ({ lineId }) => lineId === one.id);
        return Array.isReadonlyArrayNonEmpty(back)
          ? [
              {
                lineId: one.id,
                returned: inUnitOf(
                  one,
                  Array.map(back, ({ quantity }) => quantity),
                ),
              },
            ]
          : [];
      }),
    }),
  ),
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
