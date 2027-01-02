/**
 * Calendar dates: a day with no time and no time zone, such as a due date or
 * a public holiday.
 *
 * A {@link CalendarDate} is an ISO 8601 `"YYYY-MM-DD"` string, so it sorts as
 * text, encodes as itself and never shifts when a time zone changes. See
 * {@link addDays} for an example.
 *
 * @module
 */

import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Midnight UTC at the start of the day a string names, when it is a day the calendar has. */
const midnight = (value: string): Option.Option<DateTime.Utc> =>
  Option.filter(
    DateTime.make(`${value}T00:00:00Z`),
    // A date past the end of its month rolls over rather than failing.
    (parsed) => DateTime.formatIsoDateUtc(parsed) === value,
  );

/** What a generated date is drawn from, nearly all of it days the calendar has: of any digits, few are. */
const LIKELY = { source: "^[12]\\d{3}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|30)$", flags: "" };

/** A calendar date, `"YYYY-MM-DD"`: a day the calendar has (never `"2026-02-30"`). */
export const CalendarDate = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { arbitraryConstraint: { patterns: [LIKELY] } }),
  Schema.makeFilter((value: string) => Option.isSome(midnight(value)), {
    identifier: "CalendarDate",
    title: "Calendar date",
    description: "A day the calendar has, as YYYY-MM-DD",
    expected: "a calendar date (YYYY-MM-DD)",
  }),
).pipe(Schema.brand("CalendarDate"));

/** A calendar date, `"YYYY-MM-DD"`. */
export type CalendarDate = typeof CalendarDate.Type;

/** The start of the date in UTC, for arithmetic. */
const toUtc = (date: CalendarDate): DateTime.Utc => DateTime.makeUnsafe(`${date}T00:00:00Z`);

const fromUtc = (at: DateTime.Utc): CalendarDate =>
  CalendarDate.make(DateTime.formatIsoDateUtc(at));

/** The date it is at a moment, in the moment's own time zone (UTC for a `DateTime.Utc`). */
export const fromDateTime = (at: DateTime.DateTime): CalendarDate =>
  CalendarDate.make(DateTime.formatIsoDate(at));

/** The calendar year, such as 2026. */
export const year = (date: CalendarDate): number => DateTime.getPartUtc(toUtc(date), "year");

/** The day of the week, from 0 (Sunday) to 6 (Saturday). */
export const weekday = (date: CalendarDate): number => DateTime.getPartUtc(toUtc(date), "weekDay");

/**
 * The date a number of days later (earlier when negative).
 *
 * @example
 * ```ts
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 *
 * const issued = CalendarDate.CalendarDate.make("2026-12-23");
 * console.log(CalendarDate.addDays(issued, 14)); // "2027-01-06"
 * console.log(CalendarDate.weekday(issued)); // 3 (Wednesday)
 * ```
 */
export const addDays = (date: CalendarDate, days: number): CalendarDate =>
  fromUtc(DateTime.add(toUtc(date), { days }));

/**
 * The date a number of months later (earlier when negative), or the last day
 * of that month when it is shorter.
 *
 * @example
 * ```ts
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 *
 * const from = CalendarDate.CalendarDate.make("2026-01-31");
 * console.log(CalendarDate.addMonths(from, 1)); // "2026-02-28"
 * console.log(CalendarDate.addMonths(from, 2)); // "2026-03-31"
 * ```
 */
export const addMonths = (date: CalendarDate, months: number): CalendarDate =>
  fromUtc(DateTime.add(toUtc(date), { months }));

const DAY_MILLIS = 86_400_000;

/**
 * How many days later one date is than another: negative when it is earlier,
 * and zero for the same day.
 *
 * @example
 * ```ts
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 *
 * const from = CalendarDate.CalendarDate.make("2026-02-27");
 * console.log(CalendarDate.daysBetween(from, CalendarDate.CalendarDate.make("2026-03-02"))); // 3
 * ```
 */
export const daysBetween = (from: CalendarDate, to: CalendarDate): number =>
  (DateTime.toEpochMillis(toUtc(to)) - DateTime.toEpochMillis(toUtc(from))) / DAY_MILLIS;
