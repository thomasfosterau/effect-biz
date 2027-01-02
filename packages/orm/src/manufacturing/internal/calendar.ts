/** Which days are worked, as the host's calendars say. */

import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Country from "@thomasfosterau/effect-biz/Country";
import type * as HolidayCalendar from "@thomasfosterau/effect-biz/HolidayCalendar";
import type { Scheduling } from "@thomasfosterau/effect-biz/manufacturing/ProviderInternal";
import * as Cache from "effect/Cache";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/** A day that a calendar is asked about. */
interface AskedDay {
  readonly day: CalendarDate.CalendarDate;
  readonly subdivision: Option.Option<string>;
}

/** Which days a country works, each asked of the host once. */
export const workedIn = (
  calendars: HolidayCalendar.HolidayCalendars["Service"],
  country: Country.CountryCode,
): Effect.Effect<Scheduling.IsWorked> =>
  Effect.map(
    Cache.make({
      capacity: 10_000,
      lookup: ({ day, subdivision }: AskedDay) =>
        calendars.isWorkingDay(day, {
          country,
          ...(Option.isSome(subdivision) && { subdivision: subdivision.value }),
        }),
    }),
    (days) => (day, subdivision) => Cache.get(days, { day, subdivision }),
  );
