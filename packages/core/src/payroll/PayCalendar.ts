/**
 * The pay calendar model: how often some of a company's employees are paid,
 * and the periods that comes to.
 *
 * A calendar keeps the first day of its first period, and everything else is
 * counted from there ({@link periodsBetween}), so that periods follow each
 * other without a gap or an overlap for as long as it is used. No period is
 * stored.
 *
 * See {@link periodsBetween} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Id from "../Id.js";
import * as Tenancy from "../Tenancy.js";

/** The kind of entity a pay calendar is: what errors, events and policies name. */
export const ENTITY = "PayCalendar";

/** The id of a pay calendar. */
export const PayCalendarId = Id.make("PayCalendarId");

/** The id of a pay calendar. */
export type PayCalendarId = typeof PayCalendarId.Type;

/**
 * What a contract of employment names a pay calendar by, such as
 * `"FORTNIGHTLY"`. It is unique within the company, whatever its case, and
 * never changes.
 */
export const Code = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(50));

/** What a contract of employment names a pay calendar by. */
export type Code = typeof Code.Type;

const Name = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200));

/** How long a pay period is: a number of weeks, or of calendar months. */
export const Frequency = Schema.Literals([
  "weekly",
  "fortnightly",
  "four-weekly",
  "monthly",
  "quarterly",
]);

/** How long a pay period is. */
export type Frequency = typeof Frequency.Type;

/**
 * How many days after the last day of a period it is paid: negative for
 * before it, as when a month is paid in the middle of it.
 */
export const PaymentOffset = Schema.Int.check(Schema.isBetween({ minimum: -100, maximum: 100 }));

/** Days from the end of a period to the day it is paid. */
export type PaymentOffset = typeof PaymentOffset.Type;

/** How often some of a company's employees are paid. */
export class PayCalendar extends Schema.Class<PayCalendar, { readonly brand: unique symbol }>(
  "@effect-biz/payroll/PayCalendar/PayCalendar",
)({
  /** Its id. */
  id: PayCalendarId,
  /** The company whose it is. */
  companyId: Tenancy.CompanyId,
  /** What contracts name it by. */
  code: Code,
  /** What people call it: "Warehouse, every second Friday". */
  name: Name,
  /** How long its periods are. It never changes. */
  frequency: Frequency,
  /**
   * The first day of its first period. It never changes. One after the 28th
   * falls on the last day of a shorter month, and on its own day again after.
   */
  startsOn: CalendarDate.CalendarDate,
  /** How many days after the last day of a period it is paid. */
  paymentOffset: PaymentOffset,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What a new pay calendar is made of. */
export const CreateInput = Schema.Struct({
  /** What contracts name it by. */
  code: Code,
  /** What people call it. */
  name: Name,
  /** How long its periods are. */
  frequency: Frequency,
  /** The first day of its first period. */
  startsOn: CalendarDate.CalendarDate,
  /** How many days after the last day of a period it is paid: on that day, unless given. */
  paymentOffset: Schema.optionalKey(PaymentOffset),
});

/** What a new pay calendar is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a pay calendar; what is left out stays. To pay by other periods, make another calendar. */
export const UpdateInput = Schema.Struct({
  /** What people call it. */
  name: Schema.optionalKey(Name),
  /** How many days after the last day of a period it is paid. */
  paymentOffset: Schema.optionalKey(PaymentOffset),
});

/** What to change of a pay calendar. */
export type UpdateInput = typeof UpdateInput.Type;

/** The days that one pay covers. */
export const PayPeriod = Schema.Struct({
  /** Which of the calendar's periods it is, from 1. */
  number: Schema.Int.check(Schema.isGreaterThan(0)),
  /** Its first day. */
  from: CalendarDate.CalendarDate,
  /** Its last day. */
  to: CalendarDate.CalendarDate,
  /** The day it is paid, which may be a weekend or a holiday. */
  paidOn: CalendarDate.CalendarDate,
});

/** The days that one pay covers. */
export type PayPeriod = typeof PayPeriod.Type;

/** The most days to list periods for at once: ten years. */
export const maxDays = 3660;

/** The days to list periods for. */
export const Days = Schema.Struct({
  /** The first. */
  from: CalendarDate.CalendarDate,
  /** The last. */
  to: CalendarDate.CalendarDate,
}).check(
  Schema.makeFilter(({ from, to }) => from <= to && CalendarDate.daysBetween(from, to) < maxDays, {
    identifier: "PayrollDays",
    title: "Days",
    description: "Some days on end, the first and the last included, and at most ten years",
    expected: `a last day that is not before the first, and at most ${maxDays} days`,
  }),
);

/** The days to list periods for. */
export type Days = typeof Days.Type;

/** What the periods of a calendar follow from. */
export type Recurring = Pick<PayCalendar, "frequency" | "startsOn" | "paymentOffset">;

/** How long the periods are, in days or in months. */
const LENGTHS = {
  weekly: { unit: "day", count: 7 },
  fortnightly: { unit: "day", count: 14 },
  "four-weekly": { unit: "day", count: 28 },
  monthly: { unit: "month", count: 1 },
  quarterly: { unit: "month", count: 3 },
} as const satisfies Record<Frequency, { readonly unit: "day" | "month"; readonly count: number }>;

/** The first day of a period, the first being 0. Each is counted from the first, never from the one before. */
const startOf = ({ frequency, startsOn }: Recurring, index: number): CalendarDate.CalendarDate => {
  const { unit, count } = LENGTHS[frequency];
  return unit === "day"
    ? CalendarDate.addDays(startsOn, index * count)
    : CalendarDate.addMonths(startsOn, index * count);
};

const monthsOf = (day: CalendarDate.CalendarDate): number =>
  CalendarDate.year(day) * 12 + Number(day.slice(5, 7));

/** Which period a day is in, the first being 0, or a negative number before it. */
const indexOf = (calendar: Recurring, day: CalendarDate.CalendarDate): number => {
  const { unit, count } = LENGTHS[calendar.frequency];
  if (unit === "day") return Math.floor(CalendarDate.daysBetween(calendar.startsOn, day) / count);
  const index = Math.floor((monthsOf(day) - monthsOf(calendar.startsOn)) / count);
  return startOf(calendar, index) > day ? index - 1 : index;
};

const periodAt = (calendar: Recurring, index: number): PayPeriod => {
  const to = CalendarDate.addDays(startOf(calendar, index + 1), -1);
  return {
    number: index + 1,
    from: startOf(calendar, index),
    to,
    paidOn: CalendarDate.addDays(to, calendar.paymentOffset),
  };
};

/** The period that a day is in, unless it is before the calendar's first. */
export const periodOn = (
  calendar: Recurring,
  day: CalendarDate.CalendarDate,
): Option.Option<PayPeriod> =>
  day < calendar.startsOn ? Option.none() : Option.some(periodAt(calendar, indexOf(calendar, day)));

/**
 * The periods that any of some days are in, in order: whole ones, so that
 * the first may begin before those days, and the last end after them.
 *
 * @example
 * ```ts
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as PayCalendar from "@thomasfosterau/effect-biz/payroll/PayCalendar";
 *
 * const day = (on: string) => CalendarDate.CalendarDate.make(on);
 * const fortnightly = {
 *   frequency: "fortnightly",
 *   startsOn: day("2026-07-06"),
 *   paymentOffset: 3,
 * } as const;
 *
 * const periods = PayCalendar.periodsBetween(fortnightly, {
 *   from: day("2026-12-25"),
 *   to: day("2027-01-08"),
 * });
 *
 * console.log(periods.map(({ from, to, paidOn }) => `${from} to ${to}, paid on ${paidOn}`));
 * // ["2026-12-21 to 2027-01-03, paid on 2027-01-06", "2027-01-04 to 2027-01-17, paid on 2027-01-20"]
 * ```
 */
export const periodsBetween = (
  calendar: Recurring,
  { from, to }: Pick<Days, "from" | "to">,
): ReadonlyArray<PayPeriod> => {
  const first = from < calendar.startsOn ? calendar.startsOn : from;
  return first > to
    ? []
    : Array.map(Array.range(indexOf(calendar, first), indexOf(calendar, to)), (index) =>
        periodAt(calendar, index),
      );
};
