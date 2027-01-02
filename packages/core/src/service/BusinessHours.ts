/**
 * The hours a support team works, and the arithmetic of time over them: when
 * four working hours from now is, and how much working time has passed.
 *
 * Nothing here reads a clock or asks for a holiday: a {@link Calendar} has
 * both the hours and the days off.
 *
 * See {@link after} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as Country from "../Country.js";

/** A time of day on a 24-hour clock: `"08:30"`. `"24:00"` is the end of the day. */
export const ClockTime = Schema.String.check(
  Schema.isPattern(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/),
).annotate({
  identifier: "ClockTime",
  title: "Clock time",
  description: "A time of day on a 24-hour clock, up to 24:00",
  examples: ["08:30", "17:00"],
});

/** A time of day on a 24-hour clock. */
export type ClockTime = typeof ClockTime.Type;

/** When a team starts and stops on a day of the week. A day with a break in it has two. */
export class Opening extends Schema.Class<Opening, { readonly brand: unique symbol }>(
  "@effect-biz/service/BusinessHours/Opening",
)(
  Schema.Struct({
    /** The day of the week, from 0 (Sunday) to 6. */
    day: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 })),
    /** When work starts. */
    from: ClockTime,
    /** When it stops, later the same day. */
    to: ClockTime,
  }).check(
    Schema.makeFilter(({ from, to }) => from < to, {
      identifier: "Opening",
      title: "Opening",
      description: "Times of a day, the end after the start",
      expected: "a start before the end",
    }),
  ),
) {}

/** What a generated name is drawn from, as few others are of a time zone. */
const LIKELY = /^(UTC|Australia\/Sydney|Europe\/London|America\/New_York)$/;

const TimeZone = Schema.String.check(
  Schema.isPattern(/^[A-Za-z]/, { arbitraryConstraint: { patterns: [LIKELY] } }),
  Schema.makeFilter((name: string) => Option.isSome(DateTime.zoneMakeNamed(name)), {
    identifier: "TimeZoneName",
    title: "Time zone",
    description: "The IANA name of a time zone",
    expected: "the IANA name of a time zone",
  }),
);

/** In the order of the week. */
const inOrder = Order.combine(
  Order.mapInput(Order.Number, ({ day }: Opening) => day),
  Order.mapInput(Order.String, ({ from }: Opening) => from),
);

const isApart = (openings: ReadonlyArray<Opening>): boolean => {
  const sorted = Array.sort(openings, inOrder);
  return Array.every(
    Array.zip(sorted, Array.drop(sorted, 1)),
    ([before, next]) => before.day !== next.day || before.to <= next.from,
  );
};

/** Where a team's public holidays are observed. */
export const HolidayRegion = Schema.Struct({
  /** The country. */
  country: Country.CountryCode,
  /** The state or province, as ISO 3166-2 has it without the country: `"NSW"`. */
  subdivision: Schema.optionalKey(Schema.NonEmptyString),
});

/** Where a team's public holidays are observed. */
export type HolidayRegion = typeof HolidayRegion.Type;

/** The hours a team works each week. */
export class BusinessHours extends Schema.Class<BusinessHours, { readonly brand: unique symbol }>(
  "@effect-biz/service/BusinessHours/BusinessHours",
)({
  /** The IANA time zone that the times are in: `"Australia/Sydney"`. */
  timeZone: TimeZone,
  /** When the team works, in any order; no two overlap. */
  openings: Schema.NonEmptyArray(Opening).check(
    Schema.isMaxLength(50),
    Schema.makeFilter(isApart, {
      identifier: "Openings",
      title: "Openings",
      description: "When a team works in a week, each time once",
      expected: "openings that do not overlap",
    }),
  ),
  /** Where its public holidays are; the team works through them all when this is `None`. */
  holidays: Schema.OptionFromNullOr(HolidayRegion),
}) {}

/** The hours, with the days within them that are not worked. */
export class Calendar extends Schema.Class<Calendar, { readonly brand: unique symbol }>(
  "@effect-biz/service/BusinessHours/Calendar",
)({
  /** The hours. */
  hours: BusinessHours,
  /** The public holidays, as far ahead and back as is asked about. */
  holidays: Schema.Array(CalendarDate.CalendarDate),
}) {}

const MINUTE = 60_000;

const minuteOf = (time: ClockTime): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/** How many minutes the team works in a week without a holiday. */
export const weeklyMinutes = ({ openings }: BusinessHours): number =>
  Array.reduce(openings, 0, (sum, { from, to }) => sum + minuteOf(to) - minuteOf(from));

/** The date a moment falls on where the team is. */
export const dateOf = ({ timeZone }: BusinessHours, at: DateTime.Utc): CalendarDate.CalendarDate =>
  CalendarDate.fromDateTime(Option.getOrElse(DateTime.setZoneNamed(at, timeZone), () => at));

/** A time of a day where the team is. One that a change of clocks skips is the moment after it. */
const momentOf = (timeZone: string, date: CalendarDate.CalendarDate, time: ClockTime): number => {
  const [day, clock] = time === "24:00" ? [CalendarDate.addDays(date, 1), "00:00"] : [date, time];
  return Option.match(
    DateTime.makeZoned(`${day}T${clock}:00.000Z`, { timeZone, adjustForTimeZone: true }),
    // `BusinessHours` has checked the zone, and the rest is always a date.
    { onNone: () => 0, onSome: DateTime.toEpochMillis },
  );
};

/** When work starts and stops on a date, as moments, in order. */
const openOn = ({ hours: { timeZone, openings }, holidays }: Calendar) => {
  const off = HashSet.fromIterable(holidays);
  const sorted = Array.sort(openings, inOrder);
  return (date: CalendarDate.CalendarDate): ReadonlyArray<readonly [number, number]> =>
    HashSet.has(off, date)
      ? []
      : Array.map(
          Array.filter(sorted, ({ day }) => day === CalendarDate.weekday(date)),
          ({ from, to }) => [momentOf(timeZone, date, from), momentOf(timeZone, date, to)] as const,
        );
};

/**
 * The moment when this much working time has passed since another. Time is
 * real time, so a day when the clocks change is as long as it is.
 *
 * @example
 * ```ts
 * import { DateTime, Option } from "effect";
 * import * as BusinessHours from "@thomasfosterau/effect-biz/service/BusinessHours";
 *
 * const hours = new BusinessHours.BusinessHours({
 *   timeZone: "Australia/Sydney",
 *   openings: [
 *     new BusinessHours.Opening({ day: 5, from: "09:00", to: "17:00" }),
 *     new BusinessHours.Opening({ day: 1, from: "09:00", to: "17:00" }),
 *   ],
 *   holidays: Option.none(),
 * });
 * const calendar = new BusinessHours.Calendar({ hours, holidays: [] });
 *
 * // Two hours from 4 pm on a Friday is 10 am on the Monday.
 * const friday = DateTime.makeUnsafe("2026-07-10T06:00:00Z");
 * const due = BusinessHours.after(calendar, friday, 120 * 60_000);
 * console.log(DateTime.formatIso(due)); // "2026-07-13T00:00:00.000Z"
 * ```
 */
export const after = (calendar: Calendar, from: DateTime.Utc, millis: number): DateTime.Utc => {
  const start = DateTime.toEpochMillis(from);
  const openingsOf = openOn(calendar);
  const seek = (date: CalendarDate.CalendarDate, left: number): number => {
    const open = Array.map(
      openingsOf(date),
      ([opens, closes]) => [Math.max(opens, start), closes] as const,
    );
    const worked = Array.scan(open, 0, (sum, [opens, closes]) => sum + Math.max(0, closes - opens));
    return Option.match(
      Array.findFirst(
        Array.zip(open, worked),
        ([[opens, closes], before]) => before + Math.max(0, closes - opens) >= left,
      ),
      {
        onSome: ([[opens], before]) => opens + left - before,
        onNone: () => seek(CalendarDate.addDays(date, 1), left - Array.lastNonEmpty(worked)),
      },
    );
  };
  return millis <= 0 ? from : DateTime.makeUnsafe(seek(dateOf(calendar.hours, from), millis));
};

/** How much working time there is between two moments, in milliseconds: none when the second is earlier. */
export const between = (calendar: Calendar, from: DateTime.Utc, to: DateTime.Utc): number => {
  const [start, end] = [DateTime.toEpochMillis(from), DateTime.toEpochMillis(to)];
  if (end <= start) return 0;
  const first = dateOf(calendar.hours, from);
  const days = CalendarDate.daysBetween(first, dateOf(calendar.hours, to));
  const openingsOf = openOn(calendar);
  return Array.reduce(
    Array.flatMap(Array.range(0, days), (day) => openingsOf(CalendarDate.addDays(first, day))),
    0,
    (sum, [opens, closes]) => sum + Math.max(0, Math.min(closes, end) - Math.max(opens, start)),
  );
};

/** Minutes as milliseconds. */
export const minutes = (count: number): number => count * MINUTE;

/** The dates whose holidays decide where this many working minutes from `from` ends, when counted from a date. */
export const horizon = (
  hours: BusinessHours,
  from: DateTime.Utc,
  count: number,
): CalendarDate.CalendarDate =>
  // Twice as long as without holidays, and two months: more days off than that are worked.
  CalendarDate.addDays(dateOf(hours, from), 14 * Math.ceil(count / weeklyMinutes(hours)) + 60);
