/**
 * Whether a supplier's bill is for what was ordered and received: three-way
 * matching, as pure rules. What is further off than a company lets through
 * waits for somebody to approve it.
 *
 * See {@link match} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Decimal from "../Decimal.js";
import * as Currency from "../Currency.js";
import * as Money from "../Money.js";
import * as Percentage from "../Percentage.js";
import * as PurchaseOrder from "../purchasing/PurchaseOrder.js";
import type * as Bill from "./Bill.js";

const Allowance = Percentage.Percentage.check(
  Schema.makeFilter(({ value }: Percentage.Percentage) => !BigDecimal.isNegative(value), {
    identifier: "MatchingAllowance",
    title: "Allowance",
    description: "A percentage of zero or more",
    expected: "a percentage of zero or more",
  }),
);

/** How far off a bill may be. Less than was agreed is never too far off. */
export const Tolerances = Schema.Struct({
  /** How much more than was received may be billed. */
  quantity: Allowance,
  /** How much more than was agreed one may cost, or the freight. */
  price: Allowance,
  /**
   * What a line may cost beyond what was agreed, whatever share of it that
   * is, so that nobody is asked about a few cents. It is in the company's
   * base currency.
   */
  amount: Decimal.Decimal.check(
    Schema.makeFilter((amount: BigDecimal.BigDecimal) => !BigDecimal.isNegative(amount), {
      identifier: "MatchingAmount",
      title: "Amount",
      description: "An amount of zero or more",
      expected: "an amount of zero or more",
    }),
  ),
});

/** How far off a bill may be. */
export type Tolerances = typeof Tolerances.Type;

/** What a company that chose nothing lets through: nothing that is off. */
export const none: Tolerances = /* @__PURE__ */ (() => {
  const nothing = new Percentage.Percentage({ value: Decimal.zero });
  return { quantity: nothing, price: nothing, amount: Decimal.zero };
})();

/**
 * What is off: `no-order` for what nobody ordered, `quantity` for more than
 * was received, `price` for a dearer one, and `freight` for dearer freight.
 * Of a credit note for a return, `no-order` is for what did not go back,
 * `quantity` for more than did, and `price` for less than it cost.
 */
export const Reason = Schema.Literals(["no-order", "quantity", "price", "freight"]);

/** What is off. */
export type Reason = typeof Reason.Type;

/** Something of a bill that is further off than the company lets through. */
export const Mismatch = Schema.Struct({
  /** What is off. */
  reason: Reason,
  /** The order's line; `None` for what was not ordered. */
  orderLineId: Schema.OptionFromNullOr(PurchaseOrder.LineId),
  /** What was received or went back, or what was agreed. */
  expected: Decimal.Decimal,
  /** What is billed, with what was billed before. */
  billed: Decimal.Decimal,
});

/** Something of a bill that is further off than the company lets through. */
export type Mismatch = typeof Mismatch.Type;

/** What was ordered, received and billed before of one line of an order. */
export interface Ordered {
  /** The order's line. */
  readonly lineId: PurchaseOrder.LineId;
  /** How much was accepted. */
  readonly received: BigDecimal.BigDecimal;
  /** What one costs, with the discount off. */
  readonly netPrice: Money.Money;
  /** What bringing all of it costs. */
  readonly freight: Option.Option<Money.Money>;
  /** How much other bills have of it, less what was credited. */
  readonly billed: BigDecimal.BigDecimal;
  /** What other bills have for bringing it. */
  readonly freightBilled: BigDecimal.BigDecimal;
}

/** What went back of one line of an order, and was credited of it before. */
export interface Returned extends Pick<Ordered, "lineId" | "netPrice"> {
  /** How much went back. */
  readonly returned: BigDecimal.BigDecimal;
  /** How much of it other credit notes have. */
  readonly credited: BigDecimal.BigDecimal;
}

/** A line of a bill, before tax. */
export interface Billed {
  /** What it is for; `None` for what names no order. */
  readonly order: Option.Option<{
    readonly lineId: PurchaseOrder.LineId;
    readonly part: Bill.Part;
  }>;
  /** How much, in the unit of the order's line. */
  readonly quantity: BigDecimal.BigDecimal;
  /** What it comes to, in the order's currency. */
  readonly net: BigDecimal.BigDecimal;
}

const sumOf = (amounts: ReadonlyArray<BigDecimal.BigDecimal>) => BigDecimal.sumAll(amounts);

/** What a whole line may differ by without being off: less than a minor unit for each that makes it up. */
const roundingOf = (count: number, { currency }: Money.Money) =>
  BigDecimal.make(BigInt(count), Currency.minorUnits(currency));

/** What of the lines is for none of some of an order's. */
const unmatched = (lines: ReadonlyArray<Billed>, known: ReadonlyArray<Pick<Ordered, "lineId">>) =>
  Array.map(
    Array.filter(
      lines,
      ({ order }) =>
        !Option.exists(order, ({ lineId }) => Array.some(known, (each) => each.lineId === lineId)),
    ),
    ({ net }): Mismatch => ({
      reason: "no-order",
      orderLineId: Option.none(),
      expected: Decimal.zero,
      billed: net,
    }),
  );

/** An amount, and as much more as a percentage allows. */
const upTo = (amount: BigDecimal.BigDecimal, allowance: Percentage.Percentage) =>
  BigDecimal.multiply(amount, BigDecimal.sum(Decimal.one, Percentage.toFactor(allowance)));

/**
 * What of a bill is further off than the company lets through: nothing when
 * it may be paid as it is. `amount` of the tolerances is in the bill's
 * currency here.
 *
 * Lines that are for one line of an order count together. Less than a minor
 * unit for each of them is rounding, and never off.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as Matching from "@thomasfosterau/effect-biz/bills/Matching";
 * import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
 *
 * const lineId = PurchaseOrder.LineId.make("0190a6e4-1c2d-7abc-8def-000000000001");
 * const ordered = {
 *   lineId,
 *   received: Decimal.make("8"),
 *   netPrice: Money.make(Decimal.make("5"), Currency.make("AUD")),
 *   freight: Option.none(),
 *   billed: Decimal.make("3"),
 *   freightBilled: Decimal.zero,
 * };
 * const reasons = (quantity: string, net: string) =>
 *   Matching.match(
 *     [
 *       {
 *         order: Option.some({ lineId, part: "goods" }),
 *         quantity: Decimal.make(quantity),
 *         net: Decimal.make(net),
 *       },
 *     ],
 *     [ordered],
 *     Matching.none,
 *   ).map(({ reason }) => reason);
 *
 * console.log(reasons("5", "25")); // []
 * console.log(reasons("6", "31")); // ["quantity", "price"]
 * ```
 */
export const match = (
  lines: ReadonlyArray<Billed>,
  orders: ReadonlyArray<Ordered>,
  { quantity: quantityAllowance, price: priceAllowance, amount: small }: Tolerances,
): ReadonlyArray<Mismatch> => {
  /** Whether what is asked is more than the company lets through, for so many lines of a bill. */
  const isDearer = (agreed: Money.Money, asked: BigDecimal.BigDecimal, count: number) => {
    const most = BigDecimal.max(
      upTo(agreed.amount, priceAllowance),
      BigDecimal.sum(agreed.amount, small),
    );
    return BigDecimal.isGreaterThanOrEqualTo(
      BigDecimal.subtract(asked, most),
      roundingOf(count, agreed),
    );
  };

  const ofOrders = Array.flatMap(orders, (ordered) => {
    const of = (part: Bill.Part) =>
      Array.filter(lines, ({ order }) =>
        Option.exists(order, (each) => each.lineId === ordered.lineId && each.part === part),
      );
    const goods = of("goods");
    const freight = of("freight");
    const quantity = sumOf(Array.map(goods, (line) => line.quantity));
    const billed = BigDecimal.sum(ordered.billed, quantity);
    const agreed = Money.multiply(ordered.netPrice, quantity);
    const asked = sumOf(Array.map(goods, ({ net }) => net));
    const freightAgreed = Option.getOrElse(ordered.freight, () =>
      Money.zero(ordered.netPrice.currency),
    );
    const freightAsked = BigDecimal.sum(
      ordered.freightBilled,
      sumOf(Array.map(freight, ({ net }) => net)),
    );
    const mismatch = (
      reason: Reason,
      expected: BigDecimal.BigDecimal,
      found: BigDecimal.BigDecimal,
    ): Mismatch => ({
      reason,
      orderLineId: Option.some(ordered.lineId),
      expected,
      billed: found,
    });
    return [
      ...(Array.isReadonlyArrayNonEmpty(goods) &&
      BigDecimal.isGreaterThan(billed, upTo(ordered.received, quantityAllowance))
        ? [mismatch("quantity", ordered.received, billed)]
        : []),
      ...(Array.isReadonlyArrayNonEmpty(goods) && isDearer(agreed, asked, goods.length)
        ? [mismatch("price", agreed.amount, asked)]
        : []),
      ...(Array.isReadonlyArrayNonEmpty(freight) &&
      isDearer(freightAgreed, freightAsked, freight.length)
        ? [mismatch("freight", freightAgreed.amount, freightAsked)]
        : []),
    ];
  });
  return [...unmatched(lines, orders), ...ofOrders];
};

/**
 * What of a credit note is further off from a return than the company lets
 * through: more than went back, or less than it cost. Crediting only some of
 * the return, or more for it, is never off.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as Matching from "@thomasfosterau/effect-biz/bills/Matching";
 * import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
 *
 * const lineId = PurchaseOrder.LineId.make("0190a6e4-1c2d-7abc-8def-000000000001");
 * const back = {
 *   lineId,
 *   returned: Decimal.make("3"),
 *   credited: Decimal.zero,
 *   netPrice: Money.make(Decimal.make("5"), Currency.make("AUD")),
 * };
 * const reasons = (quantity: string, net: string) =>
 *   Matching.matchCredit(
 *     [
 *       {
 *         order: Option.some({ lineId, part: "goods" }),
 *         quantity: Decimal.make(quantity),
 *         net: Decimal.make(net),
 *       },
 *     ],
 *     [back],
 *     Matching.none,
 *   ).map(({ reason }) => reason);
 *
 * console.log(reasons("3", "15")); // []
 * console.log(reasons("4", "18")); // ["quantity", "price"]
 * ```
 */
export const matchCredit = (
  lines: ReadonlyArray<Billed>,
  returned: ReadonlyArray<Returned>,
  { quantity: quantityAllowance, price: priceAllowance, amount: small }: Tolerances,
): ReadonlyArray<Mismatch> => [
  ...unmatched(lines, returned),
  ...Array.flatMap(returned, (back): ReadonlyArray<Mismatch> => {
    const goods = Array.filter(lines, ({ order }) =>
      Option.exists(order, ({ lineId, part }) => lineId === back.lineId && part === "goods"),
    );
    const quantity = sumOf(Array.map(goods, (line) => line.quantity));
    const credited = BigDecimal.sum(back.credited, quantity);
    const agreed = Money.multiply(back.netPrice, quantity);
    const given = sumOf(Array.map(goods, ({ net }) => net));
    const allowed = BigDecimal.max(
      BigDecimal.subtract(upTo(agreed.amount, priceAllowance), agreed.amount),
      small,
    );
    const missing = BigDecimal.subtract(BigDecimal.subtract(agreed.amount, given), allowed);
    const orderLineId = Option.some(back.lineId);
    if (!Array.isReadonlyArrayNonEmpty(goods)) return [];
    return [
      ...(BigDecimal.isGreaterThan(credited, upTo(back.returned, quantityAllowance))
        ? [
            {
              reason: "quantity" as const,
              orderLineId,
              expected: back.returned,
              billed: credited,
            },
          ]
        : []),
      ...(BigDecimal.isGreaterThanOrEqualTo(missing, roundingOf(goods.length, agreed))
        ? [{ reason: "price" as const, orderLineId, expected: agreed.amount, billed: given }]
        : []),
    ];
  }),
];
