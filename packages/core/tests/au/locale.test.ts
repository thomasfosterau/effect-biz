import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Address from "@thomasfosterau/effect-biz/Address";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as HolidayCalendar from "@thomasfosterau/effect-biz/HolidayCalendar";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Australia from "../../src/au/Australia.ts";
import * as Holidays from "../../src/au/Holidays.ts";

const AU = Country.CountryCode.make("AU");
const day = (value: string) => CalendarDate.CalendarDate.make(value);

const ofYear = Effect.fn("ofYear")(function* (year: number, subdivision?: string) {
  const { holidaysBetween } = yield* HolidayCalendar.HolidayCalendars;
  return yield* holidaysBetween(day(`${year}-01-01`), day(`${year}-12-31`), {
    country: AU,
    ...(subdivision !== undefined && { subdivision }),
  });
});

/** Each holiday as `MM-DD`, with the hours of one that is only part of the day. */
const written = Array.map(({ date, hours }: HolidayCalendar.Holiday) =>
  hours === undefined ? date.slice(5) : `${date.slice(5)} ${hours.from}-${hours.to}`,
);

/**
 * What each government lists, without what only a region or the public service
 * observes, or has no date yet (Victoria's Friday before the AFL Grand Final).
 */
const PUBLISHED: ReadonlyArray<readonly [state: string, year: number, days: string]> = [
  // https://www.act.gov.au/__data/assets/pdf_file/0018/2327004/ACT-Public-Holidays-2027.pdf
  [
    "ACT",
    2027,
    "01-01,01-26,03-08,03-26,03-27,03-28,03-29,04-25,04-26,05-31,06-14,10-04,12-25,12-26,12-27,12-28",
  ],
  // https://www.act.gov.au/__data/assets/pdf_file/0016/3003712/ACT-Public-Holidays-2028.pdf
  [
    "ACT",
    2028,
    "01-01,01-03,01-26,03-13,04-14,04-15,04-16,04-17,04-25,05-29,06-12,10-02,12-25,12-26",
  ],
  // https://www.nsw.gov.au/about-nsw/public-holidays
  [
    "NSW",
    2027,
    "01-01,01-26,03-26,03-27,03-28,03-29,04-25,04-26,06-14,10-04,12-25,12-26,12-27,12-28",
  ],
  // Not listed yet: by s 4 of the Public Holidays Act 2010 (NSW).
  ["NSW", 2028, "01-01,01-03,01-26,04-14,04-15,04-16,04-17,04-25,06-12,10-02,12-25,12-26"],
  // https://nt.gov.au/nt-public-holidays
  [
    "NT",
    2027,
    "01-01,01-26,03-26,03-27,03-28,03-29,04-26,05-03,06-14,08-02,12-24 19:00-24:00,12-25,12-26,12-27,12-28,12-31 19:00-24:00",
  ],
  [
    "NT",
    2028,
    "01-01,01-03,01-26,04-14,04-15,04-16,04-17,04-25,05-01,06-12,08-07,12-24 19:00-24:00,12-25,12-26,12-31 19:00-24:00",
  ],
  // https://www.qld.gov.au/recreation/travel/holidays/public
  [
    "QLD",
    2027,
    "01-01,01-26,03-26,03-27,03-28,03-29,04-26,05-03,10-04,12-24 18:00-24:00,12-25,12-26,12-27,12-28",
  ],
  [
    "QLD",
    2028,
    "01-01,01-03,01-26,04-14,04-15,04-16,04-17,04-25,05-01,10-02,12-24 18:00-24:00,12-25,12-26",
  ],
  // https://safework.sa.gov.au/resources/public-holidays
  [
    "SA",
    2027,
    "01-01,01-26,03-08,03-26,03-27,03-28,03-29,04-25,06-14,10-04,12-24 19:00-24:00,12-25,12-26,12-27,12-28,12-31 19:00-24:00",
  ],
  [
    "SA",
    2028,
    "01-01,01-03,01-26,03-13,04-14,04-15,04-16,04-17,04-25,06-12,10-02,12-24 19:00-24:00,12-25,12-26,12-31 19:00-24:00",
  ],
  // https://worksafe.tas.gov.au/topics/laws-and-compliance/public-holidays. It lists 1 January
  // 2028, which s 4 of the Statutory Holidays Act 2000 (Tas) moves to the Monday.
  ["TAS", 2027, "01-01,01-26,03-08,03-26,03-28,03-29,04-25,06-14,12-25,12-27,12-28"],
  ["TAS", 2028, "01-03,01-26,03-13,04-14,04-16,04-17,04-25,06-12,12-25,12-26"],
  // https://business.vic.gov.au/business-information/public-holidays/victorian-public-holidays-2027
  [
    "VIC",
    2027,
    "01-01,01-26,03-08,03-26,03-27,03-28,03-29,04-25,06-14,11-02,12-25,12-26,12-27,12-28",
  ],
  // https://business.vic.gov.au/business-information/public-holidays/victorian-public-holidays-2028
  ["VIC", 2028, "01-01,01-03,01-26,03-13,04-14,04-15,04-16,04-17,04-25,06-12,11-07,12-25,12-26"],
  // https://www.wa.gov.au/service/employment/workplace-arrangements/public-holidays-western-australia
  ["WA", 2026, "01-01,01-26,03-02,04-03,04-05,04-06,04-25,04-27,06-01,09-28,12-25,12-26,12-28"],
  [
    "WA",
    2027,
    "01-01,01-26,03-01,03-26,03-28,03-29,04-25,04-26,06-07,09-27,12-25,12-26,12-27,12-28",
  ],
  [
    "WA",
    2028,
    "01-01,01-03,01-26,03-13,04-14,04-15,04-16,04-17,04-25,06-12,09-25,11-13,12-25,12-26",
  ],
  // It lists a Show Day too, still to be proclaimed.
  ["WA", 2029, "01-01,01-26,03-19,03-30,03-31,04-01,04-02,04-25,06-11,11-12,12-25,12-26"],
];

const sydney = {
  lines: ["Level 1", "1 Example St"],
  locality: Option.some("Sydney"),
  subdivision: Option.some("NSW"),
  postcode: Option.some("2000"),
  country: AU,
} as const;

const problems = (result: Result.Result<unknown, { readonly issues: ReadonlyArray<object> }>) =>
  Result.match(result, { onFailure: ({ issues }) => issues, onSuccess: () => [] });

layer(Australia.layer)("Australia.layer", (it) => {
  it.effect.each(PUBLISHED)("has the holidays %s lists for %i", ([state, year, days]) =>
    Effect.gen(function* () {
      expect(written(yield* ofYear(year, state))).toEqual(days.split(","));
    }),
  );

  it.effect("has only the holidays that all observe when no state is named", () =>
    Effect.gen(function* () {
      expect(written(yield* ofYear(2027))).toEqual(
        "01-01,01-26,03-26,03-28,03-29,04-25,12-25,12-26,12-27,12-28".split(","),
      );
    }),
  );

  it.effect("names what an added day is for, and works a day whose evening is a holiday", () =>
    Effect.gen(function* () {
      const { holidaysBetween, isWorkingDay } = yield* HolidayCalendar.HolidayCalendars;
      const region = { country: AU, subdivision: "SA" };
      const added = yield* holidaysBetween(day("2027-12-27"), day("2027-12-28"), region);
      expect(added.map(({ name }) => name)).toEqual([
        "Additional public holiday for Christmas Day",
        "Additional public holiday for Proclamation Day",
      ]);
      expect(yield* isWorkingDay(day("2027-12-24"), region)).toBe(true);
      expect(yield* isWorkingDay(day("2027-12-27"), region)).toBe(false);
    }),
  );

  it.effect("refuses a postcode of another state, but not one that crosses the border", () =>
    Effect.gen(function* () {
      const { validate } = yield* Address.AddressFormats;
      const check = (subdivision: string, postcode: string) =>
        validate(
          new Address.Address({
            ...sydney,
            subdivision: Option.some(subdivision),
            postcode: Option.some(postcode),
          }),
        );
      // A street in each, then boxes, external territories and border towns.
      const right =
        "NSW 2000,ACT 2601,VIC 3000,QLD 4000,SA 5000,WA 6000,TAS 7000,NT 0800," +
        "NSW 1001,ACT 0200,VIC 8001,QLD 9726,NT 0901,NSW 2899,WA 6798,TAS 7151," +
        "ACT 2540,ACT 2620,NSW 2620,NSW 2611,NSW 3644,NSW 4383,QLD 2406,NT 4825,SA 0872,WA 0872";
      const refused = (pairs: string) =>
        Array.filter(pairs.split(","), (pair) => {
          const [state = "", postcode = ""] = pair.split(" ");
          return Array.isReadonlyArrayNonEmpty(problems(check(state, postcode)));
        });
      expect(refused(right)).toEqual([]);
      const wrong = "NSW 3000,ACT 2000,NSW 2600,VIC 2000,TAS 3000,NT 0872x,NSW 200";
      expect(refused(wrong)).toEqual(wrong.split(","));
      expect(problems(check("TAS", "3000"))).toEqual([
        expect.objectContaining({ path: ["postcode"] }),
      ]);
      // Of a state that there is not, only the state is wrong.
      expect(problems(check("XX", "2000"))).toEqual([
        expect.objectContaining({ path: ["subdivision"] }),
      ]);
    }),
  );

  it.effect("needs every part of an address, and prints the last line in capitals", () =>
    Effect.gen(function* () {
      const { print, validate } = yield* Address.AddressFormats;
      const none = Option.none<string>();
      const bare = { ...sydney, locality: none, subdivision: none, postcode: none };
      expect(problems(validate(new Address.Address(bare)))).toHaveLength(3);
      const address = new Address.Address(sydney);
      const lines = ["Level 1", "1 Example St", "SYDNEY NSW 2000"];
      expect(print(address, { from: AU })).toEqual(lines);
      expect(print(address)).toEqual([...lines, "AUSTRALIA"]);
    }),
  );
});

const grandFinal = { date: day("2027-09-24"), name: "Friday before the AFL Grand Final" };

layer(
  Localisation.layer([
    Australia.locale,
    { holidayCalendars: [Holidays.calendarWith([{ ...grandFinal, subdivision: "VIC" }])] },
  ]),
)("Holidays.calendarWith", (it) => {
  it.effect("adds a host's days to the state's own", () =>
    Effect.gen(function* () {
      expect(yield* ofYear(2027, "VIC")).toHaveLength(15);
      expect(yield* ofYear(2027, "VIC")).toContainEqual(expect.objectContaining(grandFinal));
      expect(yield* ofYear(2027, "NSW")).toHaveLength(14);
    }),
  );
});
