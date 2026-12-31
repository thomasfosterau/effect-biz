/**
 * Payment terms: when a document is due, in how many instalments, and what
 * paying early takes off. "30 days from the end of the month, or 2% off
 * within ten days" is one.
 *
 * {@link schedule} works out what they come to for a document's day and total.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Decimal from "../Decimal.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as Percentage from "../Percentage.js";
import type * as Rounding from "../Rounding.js";

/** The kind of entity payment terms are: what errors, events and policies name. */
export const ENTITY = "PaymentTerm";

/** The id of payment terms. */
export const PaymentTermId = Id.make("PaymentTermId");

/** The id of payment terms. */
export type PaymentTermId = typeof PaymentTermId.Type;

/**
 * What documents and profiles name payment terms by, such as `"NET30"`. It is
 * unique among a tenant's, whatever its case, and never changes.
 */
export const Code = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(50));

/** What documents and profiles name payment terms by. */
export type Code = typeof Code.Type;

const Name = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200));

/** Ten years is as long as anybody waits. */
const Days = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3650 }));

/** When something is due, counted from the document's own day. */
export const Due = Schema.Union([
  /** A number of days after the document: 0 is on the day itself. */
  Schema.TaggedStruct("Days", { days: Days }),
  /** A number of days after the end of the document's month: 0 is its last day. */
  Schema.TaggedStruct("EndOfMonth", { days: Days }),
  /** A day of a later month, or its last day when it is shorter: the 20th of next month. */
  Schema.TaggedStruct("DayOfMonth", {
    day: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 31 })),
    /** How many months after the document's: 1 is the next. */
    months: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 120 })),
  }),
]);

/** When something is due, counted from the document's own day. */
export type Due = typeof Due.Type;

/** One of the payments that a total is made in. */
export const Instalment = Schema.Struct({
  /** Its share of the total against the others': 30 and 70, or 1 and 1 and 1. */
  parts: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })),
  /** When it is due. */
  due: Due,
});

/** One of the payments that a total is made in. */
export type Instalment = typeof Instalment.Type;

const OffPrice = Percentage.Percentage.check(
  Schema.makeFilter(
    ({ value }: Percentage.Percentage) =>
      BigDecimal.isPositive(value) && BigDecimal.isLessThan(value, Decimal.make("100")),
    {
      identifier: "EarlyPaymentPercentage",
      title: "Early payment percentage",
      description: "A percentage above 0 and below 100",
      expected: "a percentage above 0 and below 100",
    },
  ),
);

/** What paying the whole document early takes off. */
export const EarlyPayment = Schema.Struct({
  /** How much of the total comes off. */
  percentage: OffPrice,
  /** Within how many days of the document it must be paid. */
  days: Days,
});

/** What paying the whole document early takes off. */
export type EarlyPayment = typeof EarlyPayment.Type;

const Instalments = Schema.NonEmptyArray(Instalment).check(Schema.isMaxLength(120));

/** Payment terms that a tenant's documents may name. */
export class PaymentTerm extends Schema.Class<PaymentTerm, { readonly brand: unique symbol }>(
  "@effect-biz/payment-terms/PaymentTerm/PaymentTerm",
)({
  /** Their id. */
  id: PaymentTermId,
  /** What documents and profiles name them by. */
  code: Code,
  /** What they are called: "30 days from the end of the month". */
  name: Name,
  /** The payments the total is made in: one for terms without instalments. */
  instalments: Instalments,
  /** What paying early takes off. */
  earlyPayment: Schema.OptionFromNullOr(EarlyPayment),
  /** Who created and last changed them, when, and the version. */
  audit: Audit.AuditFields,
}) {}

/** What new payment terms are made of. */
export const CreateInput = Schema.Struct({
  /** What documents and profiles name them by. */
  code: Code,
  /** What they are called. */
  name: Name,
  /** The payments the total is made in. */
  instalments: Instalments,
  /** What paying early takes off. */
  earlyPayment: Schema.optionalKey(EarlyPayment),
});

/** What new payment terms are made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of payment terms; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** What they are called. */
  name: Schema.optionalKey(Name),
  /** The payments the total is made in. */
  instalments: Schema.optionalKey(Instalments),
  /** What paying early takes off. */
  earlyPayment: Schema.optionalKey(Schema.OptionFromNullOr(EarlyPayment)),
});

/** What to change of payment terms. */
export type UpdateInput = typeof UpdateInput.Type;

/** What a schedule is of: the document's day and its total. */
export const ScheduleInput = Schema.Struct({
  /** The day of the document. */
  on: CalendarDate.CalendarDate,
  /** What it comes to. */
  total: Money.Money,
});

/** What a schedule is of. */
export type ScheduleInput = typeof ScheduleInput.Type;

/** When a document is to be paid. */
export class Schedule extends Schema.Class<Schedule, { readonly brand: unique symbol }>(
  "@effect-biz/payment-terms/PaymentTerm/Schedule",
)({
  /** The payments, the first due first. They add up to the total. */
  instalments: Schema.NonEmptyArray(
    Schema.Struct({
      /** The day it is due. */
      dueOn: CalendarDate.CalendarDate,
      /** How much is due. */
      amount: Money.Money,
    }),
  ),
  /** The day by which all of it is due. */
  dueOn: CalendarDate.CalendarDate,
  /** What paying all of it early takes off. */
  earlyPayment: Schema.OptionFromNullOr(
    Schema.Struct({
      /** The last day it counts. */
      until: CalendarDate.CalendarDate,
      /** What comes off the total. */
      discount: Money.Money,
    }),
  ),
}) {}

const firstOfMonth = (date: CalendarDate.CalendarDate): CalendarDate.CalendarDate =>
  CalendarDate.CalendarDate.make(`${date.slice(0, 7)}-01`);

/** The last day of the month that is a number of months after a date's. */
const endOfMonth = (date: CalendarDate.CalendarDate, months: number): CalendarDate.CalendarDate =>
  CalendarDate.addDays(CalendarDate.addMonths(firstOfMonth(date), months + 1), -1);

const byDay: O.Order<CalendarDate.CalendarDate> = O.String;

const earlier = O.min(byDay);

/**
 * The day something is due, for a document of a day.
 *
 * @example
 * ```ts
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as PaymentTerm from "@thomasfosterau/effect-biz/payment-terms/PaymentTerm";
 *
 * const on = CalendarDate.CalendarDate.make("2028-01-31");
 * console.log(PaymentTerm.dueOn({ _tag: "Days", days: 30 }, on)); // "2028-03-01"
 * console.log(PaymentTerm.dueOn({ _tag: "EndOfMonth", days: 30 }, on)); // "2028-03-01"
 * console.log(PaymentTerm.dueOn({ _tag: "DayOfMonth", day: 31, months: 1 }, on)); // "2028-02-29"
 * ```
 */
export const dueOn = (due: Due, on: CalendarDate.CalendarDate): CalendarDate.CalendarDate =>
  Match.valueTags(due, {
    Days: ({ days }) => CalendarDate.addDays(on, days),
    EndOfMonth: ({ days }) => CalendarDate.addDays(endOfMonth(on, 0), days),
    DayOfMonth: ({ day, months }) =>
      earlier(
        CalendarDate.addDays(CalendarDate.addMonths(firstOfMonth(on), months), day - 1),
        endOfMonth(on, months),
      ),
  });

/**
 * When a document is to be paid under some terms. The total is rounded with
 * the policy and split so that the instalments add up to it exactly; the odd
 * cents go where `Money.allocate` puts them.
 *
 * @example
 * ```ts
 * import { BigDecimal, Option, Result } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as PaymentTerm from "@thomasfosterau/effect-biz/payment-terms/PaymentTerm";
 *
 * const aud = Currency.make("AUD");
 * const { instalments } = Result.getOrThrow(
 *   PaymentTerm.schedule(
 *     {
 *       instalments: [
 *         { parts: 30, due: { _tag: "Days", days: 0 } },
 *         { parts: 70, due: { _tag: "EndOfMonth", days: 30 } },
 *       ],
 *       earlyPayment: Option.none(),
 *     },
 *     {
 *       on: CalendarDate.CalendarDate.make("2026-06-10"),
 *       total: Money.make(Decimal.make("99.99"), aud),
 *     },
 *     Money.halfEven(aud),
 *   ),
 * );
 *
 * for (const { dueOn, amount } of instalments) {
 *   console.log(dueOn, BigDecimal.format(amount.amount));
 * }
 * // "2026-06-10" "30"
 * // "2026-07-30" "69.99"
 * ```
 */
export const schedule = (
  { instalments, earlyPayment }: Pick<PaymentTerm, "instalments" | "earlyPayment">,
  { on, total }: ScheduleInput,
  policy: Rounding.RoundingPolicy,
): Result.Result<Schedule, BizError.BusinessRuleViolation> => {
  const shares = Array.map(instalments, ({ parts }) => BigDecimal.fromBigInt(BigInt(parts)));
  return Result.map(Money.allocate(total, shares, policy), (amounts) => {
    const payments = Array.sortWith(
      Array.zipWith(instalments, amounts, ({ due }, amount) => ({ dueOn: dueOn(due, on), amount })),
      (payment) => payment.dueOn,
      byDay,
    );
    return new Schedule({
      instalments: payments,
      dueOn: Array.lastNonEmpty(payments).dueOn,
      earlyPayment: Option.map(earlyPayment, ({ percentage, days }) => ({
        until: CalendarDate.addDays(on, days),
        discount: Money.make(
          Percentage.of(Money.round(total, policy).amount, percentage, policy),
          total.currency,
        ),
      })),
    });
  });
};
