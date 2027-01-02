/**
 * A shift: what happened at a register from when somebody put a float in its
 * drawer until somebody counted it. A closed shift is its closing report (a
 * "Z report"), and never changes.
 *
 * What should be in the drawer is {@link expectedCash}. What was counted less
 * that is the variance: above zero when there is too much.
 *
 * See {@link expectedCash} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Currency from "../Currency.js";
import * as Decimal from "../Decimal.js";
import * as Money from "../Money.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as CashMovement from "./CashMovement.js";
import * as Register from "./Register.js";
import * as Store from "./Store.js";

/** The kind of entity a shift is: what errors, events and policies name. */
export const ENTITY = "Shift";

/** A shift's id. */
export const ShiftId = Register.ShiftId;

/** A shift's id. */
export type ShiftId = Register.ShiftId;

/** Where a shift is in its life. */
export const Status = Schema.Literals(["open", "closed"]);

/** Where a shift is in its life. */
export type Status = typeof Status.Type;

/** A way of paying: {@link cash}, or a code of the host's such as `card`. */
export const Tender = Schema.String.check(
  Schema.isPattern(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  Schema.isMaxLength(50),
).annotate({
  identifier: "Tender",
  title: "Tender",
  description: "A way of paying: lower-case letters and digits, with - between them",
  examples: ["cash", "card"],
});

/** A way of paying. */
export type Tender = typeof Tender.Type;

/** The tender that goes in the drawer. */
export const cash: Tender = "cash";

/** What a shift took and gave back by one tender. */
export const Taking = Schema.Struct({
  /** The way of paying. */
  tender: Tender,
  /** What sales took, less the change given. */
  sales: Money.Money,
  /** What refunds gave back. */
  refunds: Money.Money,
});

/** What a shift took and gave back by one tender. */
export type Taking = typeof Taking.Type;

/** What happened in a shift, added up. Every amount is zero or more. */
export const Totals = Schema.Struct({
  /** What was taken and given back, by tender, in the order they were first used. */
  takings: Schema.Array(Taking),
  /** The tax in its sales. */
  salesTax: Money.Money,
  /** The tax in its refunds. */
  refundedTax: Money.Money,
  /** The cash that was put in the drawer. */
  paidIn: Money.Money,
  /** The cash that was spent from it. */
  paidOut: Money.Money,
  /** The cash that was taken to the safe or the bank. */
  dropped: Money.Money,
  /** How often the drawer was opened for none of these. */
  noSales: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

/** What happened in a shift, added up. */
export type Totals = typeof Totals.Type;

/** The notes or coins of one value that were counted. */
export const Counted = Schema.Struct({
  /** What one of them is worth, in the shift's currency: above zero. */
  denomination: Decimal.Decimal.check(
    Schema.makeFilter(BigDecimal.isPositive, {
      identifier: "Denomination",
      title: "Denomination",
      description: "What a note or a coin is worth",
      expected: "an amount above zero",
    }),
  ),
  /** How many there are. */
  pieces: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

/** The notes or coins of one value that were counted. */
export type Counted = typeof Counted.Type;

/** How a shift ended. */
export const Closing = Schema.Struct({
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** The id of who closed it. */
  by: Schema.String,
  /** What was in the drawer, by denomination. */
  count: Schema.Array(Counted),
  /** What that comes to. */
  counted: Money.Money,
  /** What should have been there. */
  expected: Money.Money,
  /** What was counted less what was expected: below zero when some is missing. */
  variance: Money.Money,
  /** Why they differ, or anything else that was noted. */
  reason: Schema.OptionFromNullOr(CashMovement.Reason),
});

/** How a shift ended. */
export type Closing = typeof Closing.Type;

/** What happened at a register between a float and a count. */
export class Shift extends Schema.Class<Shift, { readonly brand: unique symbol }>(
  "@effect-biz/pos/Shift/Shift",
)({
  /** Its id. */
  id: ShiftId,
  /** The company that sells. */
  companyId: Tenancy.CompanyId,
  /** The store it was in. */
  storeId: Store.StoreId,
  /** The register it was on. */
  registerId: Register.RegisterId,
  /** Which shift of the register it is, from 1, with none left out. */
  number: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  /** The currency of every amount. */
  currency: Currency.CurrencyCode,
  /** What was in the drawer when it began. */
  float: Money.Money,
  /** What happened in it. */
  totals: Totals,
  /** Whether it is over. */
  status: Status,
  /** How it ended, once it has. */
  closing: Schema.OptionFromNullOr(Closing),
  /** Who opened it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** What opening a shift takes. */
export const OpenInput = Schema.Struct({
  /** The register. */
  registerId: Register.RegisterId,
  /** What is in the drawer, in the store's currency: zero or more. */
  float: Money.Money.check(
    Schema.makeFilter((money: Money.Money) => !Money.isNegative(money), {
      identifier: "Float",
      title: "Float",
      description: "An amount of zero or more",
      expected: "an amount of zero or more",
    }),
  ),
});

/** What opening a shift takes. */
export type OpenInput = typeof OpenInput.Type;

/** What closing a shift takes. */
export const CloseInput = Schema.Struct({
  /** What is in the drawer, by denomination: empty when nothing is. */
  count: Schema.Array(Counted),
  /** Why it is not what was expected: needed when it is not. */
  reason: Schema.optionalKey(CashMovement.Reason),
});

/** What closing a shift takes. */
export type CloseInput = typeof CloseInput.Type;

/** Which shifts to find: those that meet every condition given. */
export type ShiftQuery = Query.Query<Shift>;

/** Every amount of a shift is in its currency, so there is nothing to refuse. */
const sumOf = (amounts: ReadonlyArray<Money.Money>) =>
  BigDecimal.sumAll(Array.map(amounts, ({ amount }) => amount));

/**
 * What should be in a shift's drawer: its float and what sales took in cash
 * and was paid in, less what was refunded in cash, paid out and dropped.
 *
 * @example
 * ```ts
 * import { BigDecimal } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as Shift from "@thomasfosterau/effect-biz/pos/Shift";
 *
 * const currency = Currency.make("AUD");
 * const aud = (amount: string) => Money.make(Decimal.make(amount), currency);
 * const expected = Shift.expectedCash({
 *   currency,
 *   float: aud("200"),
 *   totals: {
 *     takings: [
 *       { tender: "cash", sales: aud("85.30"), refunds: aud("10") },
 *       { tender: "card", sales: aud("410"), refunds: aud("0") },
 *     ],
 *     salesTax: aud("45"),
 *     refundedTax: aud("0.91"),
 *     paidIn: aud("0"),
 *     paidOut: aud("4.50"),
 *     dropped: aud("100"),
 *     noSales: 1,
 *   },
 * });
 * console.log(BigDecimal.format(expected.amount)); // "170.8"
 * ```
 */
export const expectedCash = ({
  currency,
  float,
  totals: { takings, paidIn, paidOut, dropped },
}: Pick<Shift, "currency" | "float" | "totals">): Money.Money => {
  const nothing = { sales: Money.zero(currency), refunds: Money.zero(currency) };
  const { sales, refunds } = Option.getOrElse(
    Array.findFirst(takings, ({ tender }) => tender === cash),
    () => nothing,
  );
  return Money.make(
    BigDecimal.subtract(sumOf([float, sales, paidIn]), sumOf([refunds, paidOut, dropped])),
    currency,
  );
};
