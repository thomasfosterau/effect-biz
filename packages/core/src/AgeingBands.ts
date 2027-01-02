/**
 * How many days past due an amount is, in bands, as an ageing of what is owed
 * to a company, or by it, tells them apart.
 *
 * See {@link startsOf} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Schema from "effect/Schema";
import * as CalendarDate from "./CalendarDate.js";

/** The last day of each band of lateness but the last, which has no end: 30, 60 and 90. */
export const AgeingBands = Schema.NonEmptyArray(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3650 })),
).check(
  Schema.isMaxLength(12),
  Schema.makeFilter(
    (days: ReadonlyArray<number>) =>
      Array.every(Array.zip(days, Array.drop(days, 1)), ([day, next]) => day < next),
    {
      identifier: "AgeingBands",
      title: "Ageing bands",
      description: "Numbers of days, each more than the one before",
      expected: "numbers of days, each more than the one before",
    },
  ),
);

/** The last day of each band of lateness but the last. */
export type AgeingBands = typeof AgeingBands.Type;

/** The bands unless others are asked for: up to 30 days, 60, 90, and later. */
export const standard: AgeingBands = [30, 60, 90];

/**
 * The earliest due day in each part of an ageing but the last: first of what
 * is not past due, then of each band. What is due earlier than all of them
 * is in the last.
 *
 * @example
 * ```ts
 * import * as AgeingBands from "@thomasfosterau/effect-biz/AgeingBands";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 *
 * const asAt = CalendarDate.CalendarDate.make("2026-07-31");
 * console.log(AgeingBands.startsOf(asAt, [30, 60])); // ["2026-07-31", "2026-07-01", "2026-06-01"]
 * ```
 */
export const startsOf = (
  asAt: CalendarDate.CalendarDate,
  bands: AgeingBands,
): Array.NonEmptyReadonlyArray<CalendarDate.CalendarDate> => [
  asAt,
  ...Array.map(bands, (days) => CalendarDate.addDays(asAt, -days)),
];
