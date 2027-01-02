/**
 * What an employee's contract alone comes to in a pay period, before
 * allowances, overtime or leave. It is worked out from the contract each time
 * and never stored, so a variation that is made late is in the next answer.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as Decimal from "../Decimal.js";
import * as EmploymentContract from "../hr/EmploymentContract.js";
import * as Money from "../Money.js";
import * as PersonalData from "../PersonalData.js";
import type * as Rounding from "../Rounding.js";
import type * as PayCalendar from "./PayCalendar.js";

/** How many periods a year's salary is paid over. */
const PERIODS_A_YEAR = {
  weekly: 52n,
  fortnightly: 26n,
  "four-weekly": 13n,
  monthly: 12n,
  quarterly: 4n,
} as const satisfies Record<PayCalendar.Frequency, bigint>;

const paidDays = {
  /** The first day. */
  from: CalendarDate.CalendarDate,
  /** The last day. */
  to: CalendarDate.CalendarDate,
  /** The ordinary hours of those days: those of the work pattern, or a fifth of a week's for each from Monday to Friday where it has none. */
  ordinaryHours: EmploymentContract.Hours,
  /** The ordinary hours of a week. */
  perWeek: EmploymentContract.Hours,
};

/** Days that are paid a part of a year's salary. */
export const Salary = Schema.TaggedStruct("Salary", {
  ...paidDays,
  /** The salary of a year. */
  salary: Money.Money.pipe(PersonalData.annotate("financial")),
  /** What these days come to. */
  amount: Money.Money.pipe(PersonalData.annotate("financial")),
});

/** Days that are paid a part of a year's salary. */
export type Salary = typeof Salary.Type;

/** Days that are paid by the hour. What they come to waits for the hours worked. */
export const Hourly = Schema.TaggedStruct("Hourly", {
  ...paidDays,
  /** What an hour is paid. */
  rate: Money.Money.pipe(PersonalData.annotate("financial")),
});

/** Days that are paid by the hour. */
export type Hourly = typeof Hourly.Type;

/** What a contract comes to for some days of a period. */
export const StandardPay = Schema.Union([Salary, Hourly]);

/** What a contract comes to for some days of a period. */
export type StandardPay = typeof StandardPay.Type;

/** What is paid, and for which hours, over some days. */
type Paid = Pick<EmploymentContract.Segment, "from" | "to"> & {
  readonly terms: Pick<EmploymentContract.Terms, "pay" | "hours">;
};

/** Joins days that follow each other and are paid alike, so that a change of other terms rounds nothing twice. */
const joined = (segments: ReadonlyArray<Paid>): ReadonlyArray<Paid> =>
  Array.reduce(segments, Array.empty<Paid>(), (before, next) =>
    Option.match(
      Option.filter(
        Array.last(before),
        ({ to, terms }) =>
          CalendarDate.addDays(to, 1) === next.from &&
          Equal.equals(terms.pay, next.terms.pay) &&
          Equal.equals(terms.hours, next.terms.hours),
      ),
      {
        onNone: () => [...before, next],
        onSome: (last) => [...Array.dropRight(before, 1), { ...last, to: next.to }],
      },
    ),
  );

const daysOf = ({
  from,
  to,
}: Pick<Paid, "from" | "to">): ReadonlyArray<CalendarDate.CalendarDate> =>
  Array.makeBy(CalendarDate.daysBetween(from, to) + 1, (index) =>
    CalendarDate.addDays(from, index),
  );

const isWeekday = (day: CalendarDate.CalendarDate): boolean => CalendarDate.weekday(day) % 6 !== 0;

/** How many days from Monday to Friday there are. */
const weekdaysOf = (days: Pick<Paid, "from" | "to">): BigDecimal.BigDecimal =>
  BigDecimal.fromBigInt(BigInt(Array.filter(daysOf(days), isWeekday).length));

/** The hours that a pattern has on some days. */
const hoursOf = (
  pattern: EmploymentContract.WorkPattern,
  days: Pick<Paid, "from" | "to">,
): EmploymentContract.Hours =>
  BigDecimal.sumAll(Array.map(daysOf(days), (day) => EmploymentContract.hoursOn(pattern, day)));

const A_FIFTH = Decimal.make("0.2");

/** The ordinary hours of some days and of the whole period: by the pattern, or by weekdays where it has none there. */
const ordinaryOf = (
  { terms, ...days }: Paid,
  period: Pick<Paid, "from" | "to">,
): { readonly part: BigDecimal.BigDecimal; readonly whole: BigDecimal.BigDecimal } =>
  Option.match(
    Option.filter(terms.hours.pattern, (pattern) =>
      BigDecimal.isPositive(hoursOf(pattern, period)),
    ),
    {
      onNone: () => {
        const aDay = BigDecimal.multiply(terms.hours.perWeek, A_FIFTH);
        return {
          part: BigDecimal.multiply(weekdaysOf(days), aDay),
          whole: BigDecimal.multiply(weekdaysOf(period), aDay),
        };
      },
      onSome: (pattern) => ({ part: hoursOf(pattern, days), whole: hoursOf(pattern, period) }),
    },
  );

/**
 * What an employee's contract comes to in a period: a line for each run of
 * days that was paid alike. `segments` are their terms on the days of the
 * period, as `EmploymentContracts.between` gives them.
 *
 * A period's salary is a year's over 52, 26, 13, 12 or 4. Days that are not a
 * whole period are paid their share of it: by the hours of the work pattern,
 * or by the days from Monday to Friday where there is none.
 *
 * @example
 * ```ts
 * import { Array, Option } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as StandardPay from "@thomasfosterau/effect-biz/payroll/StandardPay";
 *
 * const day = (on: string) => CalendarDate.CalendarDate.make(on);
 * const AUD = Currency.make("AUD");
 * const salary = (amount: string) => ({
 *   hours: { perWeek: Decimal.make("38"), pattern: Option.none() },
 *   pay: { per: "year" as const, rate: Money.make(Decimal.make(amount), AUD), award: Option.none() },
 * });
 *
 * // A raise on the second Monday of a fortnight.
 * const lines = StandardPay.standardPayOf(
 *   [
 *     { from: day("2027-01-04"), to: day("2027-01-10"), terms: salary("78000") },
 *     { from: day("2027-01-11"), to: day("2027-01-17"), terms: salary("83200") },
 *   ],
 *   {
 *     frequency: "fortnightly",
 *     period: { from: day("2027-01-04"), to: day("2027-01-17") },
 *     rounding: Money.halfEven(AUD),
 *   },
 * );
 *
 * const amounts = Array.map(lines, (line) =>
 *   line._tag === "Salary" ? Decimal.format(line.amount.amount, 2) : Option.none(),
 * );
 * console.log(Array.getSomes(amounts)); // ["1500.00", "1600.00"]
 * ```
 */
export const standardPayOf = (
  segments: ReadonlyArray<Paid>,
  {
    frequency,
    period,
    rounding,
  }: {
    readonly frequency: PayCalendar.Frequency;
    readonly period: Pick<PayCalendar.PayPeriod, "from" | "to">;
    readonly rounding: Rounding.RoundingPolicy;
  },
): ReadonlyArray<StandardPay> =>
  Array.map(joined(segments), (paid): StandardPay => {
    const { from, to, terms } = paid;
    const { per, rate } = terms.pay;
    const { perWeek } = terms.hours;
    const { part, whole } = ordinaryOf(paid, period);
    const days = { from, to, ordinaryHours: part, perWeek };
    if (per === "hour") return { _tag: "Hourly", ...days, rate };
    // Divided once, and last, so that nothing is lost before it is rounded.
    const amount = Decimal.divide(
      BigDecimal.multiply(rate.amount, part),
      BigDecimal.multiply(whole, BigDecimal.fromBigInt(PERIODS_A_YEAR[frequency])),
      rounding,
    );
    return {
      _tag: "Salary",
      ...days,
      salary: rate,
      amount: Money.make(
        Option.getOrElse(amount, () => Decimal.zero),
        rate.currency,
      ),
    };
  });
