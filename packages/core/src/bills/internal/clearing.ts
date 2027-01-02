/** What bills clear of what was received and not billed, as pure rules. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Decimal from "../../Decimal.js";
import type * as PurchaseOrder from "../../purchasing/PurchaseOrder.js";
import * as PurchaseOrderEvent from "../../purchasing/PurchaseOrderEvent.js";
import type * as Rounding from "../../Rounding.js";
import type * as Bill from "../Bill.js";
import { isCounted } from "./rules.js";

/** What came and what was billed of one line of an order: quantities in the product's base unit, and what they come to in the company's base currency. */
export interface Goods {
  /** How much came into stock. */
  readonly received: BigDecimal.BigDecimal;
  /** What that was posted at, as received and not billed. */
  readonly value: BigDecimal.BigDecimal;
  /** How much approved bills have of it, less what credit notes take off. */
  readonly billed: BigDecimal.BigDecimal;
  /** What those come to, before tax. */
  readonly billedValue: BigDecimal.BigDecimal;
}

/** A share of an amount. */
const shareOf = (
  amount: BigDecimal.BigDecimal,
  part: BigDecimal.BigDecimal,
  whole: BigDecimal.BigDecimal,
  policy: Rounding.RoundingPolicy,
) =>
  Option.getOrElse(
    Decimal.divide(BigDecimal.multiply(amount, part), whole, policy),
    () => Decimal.zero,
  );

/** What bills are to clear: what the goods that were billed were received at, and what is not here yet at what was billed for it. */
const clearedOf = (
  { received, value, billed, billedValue }: Goods,
  policy: Rounding.RoundingPolicy,
) => {
  // All of it, and none of it once all went back and was credited.
  if (BigDecimal.equals(billed, received)) return value;
  if (BigDecimal.isZero(billed)) return Decimal.zero;
  if (BigDecimal.isNegative(received) || BigDecimal.isNegative(billed)) return billedValue;
  return BigDecimal.isLessThan(billed, received)
    ? shareOf(value, billed, received, policy)
    : BigDecimal.sum(
        value,
        shareOf(billedValue, BigDecimal.subtract(billed, received), billed, policy),
      );
};

/**
 * What is to be added to what bills themselves clear, so that goods that were
 * all billed leave nothing: more than zero when they were billed for less
 * than they came at.
 */
export const adjustmentOf = (
  goods: Goods,
  policy: Rounding.RoundingPolicy,
): BigDecimal.BigDecimal => BigDecimal.subtract(clearedOf(goods, policy), goods.billedValue);

/** What approved bills have of the goods of an order's line, less what credit notes take off. */
export const billedOf = (
  bills: ReadonlyArray<Bill.Bill>,
  orderId: PurchaseOrder.PurchaseOrderId,
  line: PurchaseOrder.OrderLine,
): Pick<Goods, "billed" | "billedValue"> => {
  const isOfLine = ({ order }: Bill.BillLine) =>
    Option.exists(
      order,
      (link) => link.orderId === orderId && link.lineId === line.id && link.part === "goods",
    );
  const counted: ReadonlyArray<Bill.Bill> = Array.filter(bills, isCounted);
  const charged = Array.flatMap(counted, (bill) => {
    const sign = BigDecimal.make(bill.kind === "bill" ? 1n : -1n, 0);
    return Array.map(
      Array.filter(Array.zip(bill.lines, bill.base.lines), ([each]) => isOfLine(each)),
      ([{ quantity }, { net }]) => ({
        billed: BigDecimal.multiply(
          PurchaseOrderEvent.movedOf(line, quantity).quantity.amount,
          sign,
        ),
        billedValue: BigDecimal.multiply(net.amount, sign),
      }),
    );
  });
  return {
    billed: BigDecimal.sumAll(Array.map(charged, ({ billed }) => billed)),
    billedValue: BigDecimal.sumAll(Array.map(charged, ({ billedValue }) => billedValue)),
  };
};
