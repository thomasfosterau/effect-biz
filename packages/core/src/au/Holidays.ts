/**
 * Australia's public holidays, by state and territory, worked out from the
 * rules of each one's Act, and the days that were declared for a single year.
 *
 * The rules are those in force from 2027; an earlier year's may differ. A day
 * that a government has yet to declare, or that only part of a state observes,
 * is not here: add it with {@link calendarWith}.
 *
 * See {@link calendarWith} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as CalendarDate from "../CalendarDate.js";
import * as Country from "../Country.js";
import type * as HolidayCalendar from "../HolidayCalendar.js";

/** What one holiday comes to in a year: a day, a day and the one added for it, or none. */
type Rule = (year: number) => ReadonlyArray<HolidayCalendar.Holiday>;

const MONDAY = 1;
const TUESDAY = 2;

const pad = (value: number, length: number) => `${value}`.padStart(length, "0");

const dateOf = (year: number, month: number, day: number): CalendarDate.CalendarDate =>
  CalendarDate.CalendarDate.make(`${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`);

/** The day itself, or the first such weekday after it. */
const onOrAfter = (date: CalendarDate.CalendarDate, weekday: number): CalendarDate.CalendarDate =>
  CalendarDate.addDays(date, (weekday - CalendarDate.weekday(date) + 7) % 7);

const isWeekend = (date: CalendarDate.CalendarDate): boolean =>
  CalendarDate.weekday(date) % 6 === 0;

const additional = (name: string): string => `Additional public holiday for ${name}`;

/** The same day every year, whatever day of the week it is. */
const fixed =
  (month: number, day: number, name: string): Rule =>
  (year) => [{ date: dateOf(year, month, day), name }];

/** The same day every year, and when that is on a weekend the Monday after it too. */
const withMonday =
  (month: number, day: number, name: string): Rule =>
  (year) => {
    const date = dateOf(year, month, day);
    return isWeekend(date)
      ? [
          { date, name },
          { date: onOrAfter(date, MONDAY), name: additional(name) },
        ]
      : [{ date, name }];
  };

/** The same day every year, or the Monday after when it is on a weekend (or only on a Sunday). */
const orMonday =
  (month: number, day: number, name: string, when = isWeekend): Rule =>
  (year) => {
    const date = dateOf(year, month, day);
    return [{ date: when(date) ? onOrAfter(date, MONDAY) : date, name }];
  };

const isSunday = (date: CalendarDate.CalendarDate): boolean => CalendarDate.weekday(date) === 0;

/** The first, second or other such weekday of a month. */
const nth =
  (place: number, weekday: number, month: number, name: string): Rule =>
  (year) => [{ date: onOrAfter(dateOf(year, month, 1 + 7 * (place - 1)), weekday), name }];

/** Easter Sunday in the Gregorian calendar, by the anonymous algorithm. */
const easterSunday = (year: number): CalendarDate.CalendarDate => {
  const golden = year % 19;
  const century = Math.floor(year / 100);
  const ofCentury = year % 100;
  const correction = Math.floor((8 * century + 13) / 25);
  const epact = (19 * golden + century - Math.floor(century / 4) - correction + 15) % 30;
  const weekday =
    (32 + 2 * (century % 4) + 2 * Math.floor(ofCentury / 4) - epact - (ofCentury % 4)) % 7;
  const late = Math.floor((golden + 11 * epact + 22 * weekday) / 451);
  return CalendarDate.addDays(dateOf(year, 3, 22), epact + weekday - 7 * late);
};

/** A day counted from Easter Sunday. */
const easter =
  (days: number, name: string): Rule =>
  (year) => [{ date: CalendarDate.addDays(easterSunday(year), days), name }];

/** A rule in force only in the years from one to another, both included. */
const between =
  (from: number, to: number, rule: Rule): Rule =>
  (year) =>
    year >= from && year <= to ? rule(year) : [];

const since = (from: number, rule: Rule): Rule => between(from, Number.POSITIVE_INFINITY, rule);

/**
 * Christmas Day, or the day after it. Every Act that adds a day for one on a
 * weekend adds the same: 27 December for Christmas Day, 28 December for the next.
 */
const christmas =
  (day: 25 | 26, name: string): Rule =>
  (year) => {
    const date = dateOf(year, 12, day);
    return isWeekend(date)
      ? [
          { date, name },
          { date: CalendarDate.addDays(date, 2), name: additional(name) },
        ]
      : [{ date, name }];
  };

const evening =
  (day: number, name: string, from: string): Rule =>
  (year) => [{ date: dateOf(year, 12, day), name, hours: { from, to: "24:00" } }];

const newYear = withMonday(1, 1, "New Year's Day");
const australiaDay = orMonday(1, 26, "Australia Day");
const goodFriday = easter(-2, "Good Friday");
const easterSaturday = easter(-1, "Easter Saturday");
const easterDay = easter(0, "Easter Sunday");
const easterMonday = easter(1, "Easter Monday");
const anzacDay = fixed(4, 25, "Anzac Day");
const anzacDayOrMonday = orMonday(4, 25, "Anzac Day", isSunday);
const christmasDay = christmas(25, "Christmas Day");
const boxingDay = christmas(26, "Boxing Day");
const kingsBirthday = nth(2, MONDAY, 6, "King's Birthday");
const octoberLabourDay = nth(1, MONDAY, 10, "Labour Day");

/** What every state and territory observes, or nearly: the answer when none is named. */
const NATIONWIDE: ReadonlyArray<Rule> = [
  newYear,
  australiaDay,
  goodFriday,
  easterDay,
  easterMonday,
  anzacDay,
  christmasDay,
  boxingDay,
];

/** Western Australia elects its parliament in March of every fourth year. */
const isElectionYearInWa = (year: number): boolean => year % 4 === 1;

const STATES: HashMap.HashMap<string, ReadonlyArray<Rule>> = HashMap.make(
  // Holidays Act 1958 (ACT), s 3.
  [
    "ACT",
    [
      newYear,
      australiaDay,
      nth(2, MONDAY, 3, "Canberra Day"),
      goodFriday,
      easterSaturday,
      easterDay,
      easterMonday,
      anzacDayOrMonday,
      (year) => [{ date: onOrAfter(dateOf(year, 5, 27), MONDAY), name: "Reconciliation Day" }],
      kingsBirthday,
      octoberLabourDay,
      christmasDay,
      boxingDay,
    ],
  ],
  // Public Holidays Act 2010 (NSW), s 4.
  [
    "NSW",
    [
      newYear,
      australiaDay,
      goodFriday,
      easterSaturday,
      easterDay,
      easterMonday,
      anzacDay,
      kingsBirthday,
      octoberLabourDay,
      christmasDay,
      boxingDay,
    ],
  ],
  // https://nt.gov.au/nt-public-holidays; Public Holidays Act 1981 (NT), sch 2.
  [
    "NT",
    [
      newYear,
      australiaDay,
      goodFriday,
      easterSaturday,
      easterDay,
      easterMonday,
      anzacDayOrMonday,
      nth(1, MONDAY, 5, "May Day"),
      kingsBirthday,
      nth(1, MONDAY, 8, "Picnic Day"),
      evening(24, "Christmas Eve", "19:00"),
      christmasDay,
      boxingDay,
      evening(31, "New Year's Eve", "19:00"),
    ],
  ],
  // Holidays Act 1983 (Qld), schedule.
  [
    "QLD",
    [
      newYear,
      australiaDay,
      goodFriday,
      easterSaturday,
      easterDay,
      easterMonday,
      anzacDayOrMonday,
      nth(1, MONDAY, 5, "Labour Day"),
      nth(1, MONDAY, 10, "King's Birthday"),
      evening(24, "Christmas Eve", "18:00"),
      christmasDay,
      boxingDay,
    ],
  ],
  // Public Holidays Act 2023 (SA), ss 3 and 4.
  [
    "SA",
    [
      newYear,
      australiaDay,
      nth(2, MONDAY, 3, "Adelaide Cup Day"),
      goodFriday,
      easterSaturday,
      easterDay,
      easterMonday,
      anzacDay,
      kingsBirthday,
      octoberLabourDay,
      evening(24, "Christmas Eve", "19:00"),
      christmasDay,
      christmas(26, "Proclamation Day"),
      evening(31, "New Year's Eve", "19:00"),
    ],
  ],
  // Statutory Holidays Act 2000 (Tas), s 4. A weekend New Year's Day or Boxing Day is moved.
  [
    "TAS",
    [
      orMonday(1, 1, "New Year's Day"),
      australiaDay,
      nth(2, MONDAY, 3, "Eight Hours Day"),
      goodFriday,
      since(2027, easterDay),
      easterMonday,
      anzacDay,
      kingsBirthday,
      christmasDay,
      (year) => Array.takeRight(boxingDay(year), 1),
    ],
  ],
  // Public Holidays Act 1993 (Vic), s 6.
  [
    "VIC",
    [
      newYear,
      australiaDay,
      nth(2, MONDAY, 3, "Labour Day"),
      goodFriday,
      easterSaturday,
      easterDay,
      easterMonday,
      anzacDay,
      kingsBirthday,
      nth(1, TUESDAY, 11, "Melbourne Cup Day"),
      christmasDay,
      boxingDay,
    ],
  ],
  // https://www.wa.gov.au/service/employment/workplace-arrangements/public-holidays-western-australia
  // and https://www.wa.gov.au/government/announcements/changes-was-public-holidays-commence-2028.
  [
    "WA",
    [
      newYear,
      australiaDay,
      between(0, 2027, nth(1, MONDAY, 3, "Labour Day")),
      since(2028, (year) => nth(isElectionYearInWa(year) ? 3 : 2, MONDAY, 3, "Labour Day")(year)),
      goodFriday,
      since(2028, easterSaturday),
      easterDay,
      easterMonday,
      withMonday(4, 25, "Anzac Day"),
      between(0, 2027, nth(1, MONDAY, 6, "Western Australia Day")),
      since(2028, kingsBirthday),
      since(2028, nth(2, MONDAY, 11, "Western Australia Day")),
      christmasDay,
      boxingDay,
    ],
  ],
);

/** A holiday that was declared for one year, where no rule gives it. */
export interface Declared extends HolidayCalendar.Holiday {
  /** The state or territory it is observed in, `"VIC"`; all of them by default. */
  readonly subdivision?: string;
}

const declared = (subdivision: string, date: string, name: string): Declared => ({
  subdivision,
  date: CalendarDate.CalendarDate.make(date),
  name,
});

const DECLARED: ReadonlyArray<Declared> = [
  // https://www.cmtedd.act.gov.au/open_government/inform/act_government_media_releases/michael-pettersson-mla-media-releases/2026/anzac-day-2027-public-holiday-arrangements
  declared("ACT", "2027-04-25", "Anzac Day"),
  // https://www.nsw.gov.au/ministerial-releases/minns-labor-government-announces-extra-public-holiday-year
  declared("NSW", "2026-04-27", additional("Anzac Day")),
  declared("NSW", "2027-04-26", additional("Anzac Day")),
  // Set by proclamation each year until 2027; the page cited for WA above lists them.
  declared("WA", "2026-09-28", "King's Birthday"),
  declared("WA", "2027-09-27", "King's Birthday"),
  // Listed there as still to be proclaimed.
  declared("WA", "2028-09-25", "Show Day"),
];

/**
 * The calendar with more holidays beside its own: a day declared since this
 * was released, the Friday before the AFL Grand Final once it is known, or the
 * show day of the region that a company is in. List it after
 * `Australia.locale`, whose calendar it takes the place of.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as HolidayCalendar from "@thomasfosterau/effect-biz/HolidayCalendar";
 * import * as Holidays from "@thomasfosterau/effect-biz/au/Holidays";
 *
 * const show = CalendarDate.CalendarDate.make("2027-08-11");
 * const calendars = HolidayCalendar.makeCalendars([
 *   Holidays.calendarWith([
 *     { date: show, name: "Royal Queensland Show", subdivision: "QLD" },
 *   ]),
 * ]);
 *
 * const { country } = Holidays.calendar;
 * const worked = (date: CalendarDate.CalendarDate) =>
 *   Effect.runSync(calendars.isWorkingDay(date, { country, subdivision: "QLD" }));
 *
 * console.log(worked(show)); // false
 * console.log(worked(CalendarDate.CalendarDate.make("2027-05-03"))); // false (Labour Day)
 * ```
 */
export const calendarWith = (more: ReadonlyArray<Declared>): HolidayCalendar.HolidayCalendar => {
  const all = [...DECLARED, ...more];
  return {
    country: Country.CountryCode.make("AU"),
    holidays: (year, subdivision) => [
      ...Array.flatMap(
        Option.getOrElse(
          Option.flatMap(subdivision, (code) => HashMap.get(STATES, code)),
          () => NATIONWIDE,
        ),
        (rule) => rule(year),
      ),
      ...Array.filter(
        all,
        (holiday) =>
          CalendarDate.year(holiday.date) === year &&
          (holiday.subdivision === undefined || Option.contains(subdivision, holiday.subdivision)),
      ),
    ],
  };
};

/**
 * Australia's public holidays. Asked of no state, it has only those that all of
 * them observe.
 */
export const calendar: HolidayCalendar.HolidayCalendar = calendarWith([]);
