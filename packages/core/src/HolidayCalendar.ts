/**
 * Public holidays and working days per country and subdivision, for leave,
 * lead times and due dates.
 *
 * A locale package describes a country as a {@link HolidayCalendar}, and
 * {@link HolidayCalendars} is the port a module asks. A country with no
 * calendar has no holidays and works Monday to Friday. The port's methods are
 * effects, so a host may answer from its own service; `./Localisation`
 * builds the layer over locale packages.
 *
 * See {@link HolidayCalendars} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import type * as BizError from "./BizError.js";
import * as CalendarDate from "./CalendarDate.js";
import type * as Country from "./Country.js";

/** A public holiday: the day it is observed, and its name. */
export interface Holiday {
  /** The day it is observed. */
  readonly date: CalendarDate.CalendarDate;
  /** Its name: `"Christmas Day"`. */
  readonly name: string;
  /**
   * The part of the day it is, in the region's own time: from `"19:00"` to
   * `"24:00"`. All day by default. A day with only a part-day holiday is worked.
   */
  readonly hours?: { readonly from: string; readonly to: string };
}

/** Where a holiday is observed: a country, and a state or province of it. */
export interface Region {
  /** The country. */
  readonly country: Country.CountryCode;
  /** The ISO 3166-2 code without the country: `"NSW"`. Without one, only nationwide holidays count. */
  readonly subdivision?: string;
}

/** What a locale package says of one country's working days. */
export interface HolidayCalendar {
  /** The country. */
  readonly country: Country.CountryCode;
  /** The days off each week, from 0 (Sunday) to 6; Saturday and Sunday by default. */
  readonly weekend?: ReadonlyArray<number>;
  /** The holidays observed in a calendar year, in a subdivision or (`None`) nationwide. */
  readonly holidays: (year: number, subdivision: Option.Option<string>) => ReadonlyArray<Holiday>;
}

/**
 * The port that knows which days are worked.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Country from "@thomasfosterau/effect-biz/Country";
 * import * as HolidayCalendar from "@thomasfosterau/effect-biz/HolidayCalendar";
 *
 * const AU = Country.CountryCode.make("AU");
 * const calendars = HolidayCalendar.makeCalendars([
 *   {
 *     country: AU,
 *     holidays: (year) => [
 *       { date: CalendarDate.CalendarDate.make(`${year}-12-25`), name: "Christmas Day" },
 *     ],
 *   },
 * ]);
 *
 * const friday = CalendarDate.CalendarDate.make("2026-12-25");
 * console.log(Effect.runSync(calendars.isWorkingDay(friday, { country: AU }))); // false
 * ```
 */
export class HolidayCalendars extends Context.Service<
  HolidayCalendars,
  {
    /** Whether a day is neither a weekend nor, all day, a holiday in the region. */
    readonly isWorkingDay: (
      date: CalendarDate.CalendarDate,
      region: Region,
    ) => Effect.Effect<boolean, BizError.Unavailable>;
    /** The region's holidays from `start` to `end`, both included and part-days too, in date order. */
    readonly holidaysBetween: (
      start: CalendarDate.CalendarDate,
      end: CalendarDate.CalendarDate,
      region: Region,
    ) => Effect.Effect<ReadonlyArray<Holiday>, BizError.Unavailable>;
  }
>()("@effect-biz/HolidayCalendar/HolidayCalendars") {}

const WEEKEND: ReadonlyArray<number> = [0, 6];

const byDate = Order.mapInput(Order.String, (holiday: Holiday): string => holiday.date);

/** The port over the calendars given; of two for one country, the last wins. */
export const makeCalendars = (
  calendars: ReadonlyArray<HolidayCalendar>,
): HolidayCalendars["Service"] => {
  const known = HashMap.fromIterable(
    Array.map(calendars, (calendar): readonly [Country.CountryCode, HolidayCalendar] => [
      calendar.country,
      calendar,
    ]),
  );
  const between = (
    start: CalendarDate.CalendarDate,
    end: CalendarDate.CalendarDate,
    region: Region,
  ): ReadonlyArray<Holiday> =>
    // `Arr.range` counts up at least once, so an empty span is ruled out first.
    start > end
      ? []
      : Option.match(HashMap.get(known, region.country), {
          onNone: () => [],
          onSome: ({ holidays }) =>
            Array.sort(
              Array.filter(
                Array.flatMap(
                  Array.range(CalendarDate.year(start), CalendarDate.year(end)),
                  (year) => holidays(year, Option.fromUndefinedOr(region.subdivision)),
                ),
                ({ date }) => date >= start && date <= end,
              ),
              byDate,
            ),
        });
  return HolidayCalendars.of({
    isWorkingDay: (date, region) =>
      Effect.sync(() => {
        const weekend = Option.flatMapNullishOr(
          HashMap.get(known, region.country),
          (calendar) => calendar.weekend,
        );
        return (
          !Option.getOrElse(weekend, () => WEEKEND).includes(CalendarDate.weekday(date)) &&
          !Array.some(between(date, date, region), ({ hours }) => hours === undefined)
        );
      }),
    holidaysBetween: (start, end, region) => Effect.sync(() => between(start, end, region)),
  });
};
