/**
 * The days on which something holds: a price, a price list, a discount.
 *
 * See {@link isWithin} for an example.
 *
 * @module
 */

import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Schema from "effect/Schema";

/** The first and the last day something holds, both of them included; always, on a side left out. */
export const Validity = Schema.Struct({
  /** The first day. */
  from: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The last day. */
  until: Schema.optionalKey(CalendarDate.CalendarDate),
}).check(
  Schema.makeFilter(
    ({ from, until }) => from === undefined || until === undefined || from <= until,
    {
      identifier: "Validity",
      title: "Validity",
      description: "A first day that is not after the last",
      expected: "a first day that is not after the last",
    },
  ),
);

/** The first and the last day something holds. */
export type Validity = typeof Validity.Type;

/** Every day. */
export const always: Validity = {};

/**
 * Whether something holds on a day.
 *
 * @example
 * ```ts
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Validity from "@thomasfosterau/effect-biz-catalogue/Validity";
 *
 * const day = (text: string) => CalendarDate.CalendarDate.make(text);
 * const june = { from: day("2026-06-01"), until: day("2026-06-30") };
 * console.log(Validity.isWithin(june, day("2026-06-30"))); // true
 * console.log(Validity.isWithin(june, day("2026-07-01"))); // false
 * ```
 */
export const isWithin = ({ from, until }: Validity, on: CalendarDate.CalendarDate): boolean =>
  (from === undefined || from <= on) && (until === undefined || on <= until);
