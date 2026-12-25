import { describe, expect } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Address from "../src/Address.ts";
import * as CalendarDate from "../src/CalendarDate.ts";
import * as Country from "../src/Country.ts";
import * as HolidayCalendar from "../src/HolidayCalendar.ts";
import * as Identifier from "../src/Identifier.ts";
import * as Localisation from "../src/Localisation.ts";

const AU = Country.CountryCode.make("AU");
const NZ = Country.CountryCode.make("NZ");
const day = (value: string) => CalendarDate.CalendarDate.make(value);

/** A fake locale package: a check-digit scheme, one country's addresses and its holidays. */
const fake: Localisation.Locale = {
  identifierSchemes: [
    {
      scheme: "AU.TEST",
      normalise: (value) => value.replaceAll(/[\s-]/g, "").toUpperCase(),
      // The last digit repeats the first.
      validate: (value) => /^\d{4}$/.test(value) && value.at(0) === value.at(-1),
    },
  ],
  addressFormats: [
    {
      country: AU,
      required: ["locality", "subdivision", "postcode"],
      subdivisions: [
        { code: "NSW", name: "New South Wales" },
        { code: "VIC", name: "Victoria" },
      ],
      postcode: (postcode) => /^\d{4}$/.test(postcode),
    },
  ],
  holidayCalendars: [
    {
      country: AU,
      holidays: (year, subdivision) => [
        { date: day(`${year}-12-25`), name: "Christmas Day" },
        { date: day(`${year}-01-01`), name: "New Year's Day" },
        ...(Option.contains(subdivision, "VIC")
          ? [{ date: day(`${year}-11-03`), name: "Melbourne Cup" }]
          : []),
      ],
    },
  ],
};

const address = (fields: Partial<ConstructorParameters<typeof Address.Address>[0]> = {}) =>
  new Address.Address({
    lines: ["1 Example St"],
    locality: Option.none(),
    subdivision: Option.none(),
    postcode: Option.none(),
    country: AU,
    ...fields,
  });

const identifier = (scheme: string, value: string) => new Identifier.Identifier({ scheme, value });

/** Each issue's path, for a failure. */
const pathsOf = (result: ReturnType<Address.AddressFormats["Service"]["validate"]>) =>
  Result.match(result, {
    onSuccess: () => [],
    onFailure: ({ issues }) => issues.map(({ path }) => path.join(".")),
  });

layer(Localisation.layerDefault)("Localisation.layerDefault", (it) => {
  it.effect("accepts any identifier that is not blank", () =>
    Effect.gen(function* () {
      const { parse } = yield* Identifier.IdentifierSchemes;
      expect(parse(identifier("AU.TEST", " x "))).toEqual(
        Result.succeed(identifier("AU.TEST", "x")),
      );
      expect(Result.isFailure(parse(identifier("AU.TEST", "  ")))).toBe(true);
    }),
  );

  it.effect("needs only a line and a country ISO assigns", () =>
    Effect.gen(function* () {
      const { validate } = yield* Address.AddressFormats;
      expect(Result.isSuccess(validate(address()))).toBe(true);
      expect(pathsOf(validate(address({ country: Country.CountryCode.make("ZZ") })))).toEqual([
        "country",
      ]);
    }),
  );

  it.effect("works Monday to Friday, with no holidays", () =>
    Effect.gen(function* () {
      const { isWorkingDay } = yield* HolidayCalendar.HolidayCalendars;
      expect(yield* isWorkingDay(day("2026-12-25"), { country: AU })).toBe(true);
      expect(yield* isWorkingDay(day("2026-12-26"), { country: AU })).toBe(false);
    }),
  );
});

layer(Localisation.layer([fake]))("Localisation.layer with a locale", (it) => {
  it.effect("normalises and validates its schemes, and never repeats a refused value", () =>
    Effect.gen(function* () {
      const { parse } = yield* Identifier.IdentifierSchemes;
      expect(parse(identifier("AU.TEST", "12-3 1"))).toEqual(
        Result.succeed(identifier("AU.TEST", "1231")),
      );
      const refused = yield* Effect.flip(
        Effect.fromResult(parse(identifier("AU.TEST", "987654321"))),
      );
      expect(refused.message).toBe("value: Not a valid AU.TEST");
      expect(Result.isSuccess(parse(identifier("NZ.OTHER", "anything")))).toBe(true);
    }),
  );

  it.effect("reports every part of an address that breaks its country's format", () =>
    Effect.gen(function* () {
      const { validate } = yield* Address.AddressFormats;
      expect(pathsOf(validate(address()))).toEqual(["locality", "subdivision", "postcode"]);
      expect(
        pathsOf(
          validate(
            address({
              locality: Option.some("Wellington"),
              subdivision: Option.some("WGN"),
              postcode: Option.some("60111"),
            }),
          ),
        ),
      ).toEqual(["subdivision", "postcode"]);
      expect(Result.isSuccess(validate(address({ country: NZ })))).toBe(true);
    }),
  );

  it.effect("prints an address with its country, unless it is posted from there", () =>
    Effect.gen(function* () {
      const { print } = yield* Address.AddressFormats;
      const sydney = address({ locality: Option.some("Sydney"), postcode: Option.some("2000") });
      expect(print(sydney)).toEqual(["1 Example St", "Sydney 2000", "AUSTRALIA"]);
      expect(print(sydney, { from: AU })).toEqual(["1 Example St", "Sydney 2000"]);
      expect(print(address(), { from: AU })).toEqual(["1 Example St"]);
    }),
  );

  it.effect("counts a subdivision's holidays only there, across year ends", () =>
    Effect.gen(function* () {
      const { holidaysBetween, isWorkingDay } = yield* HolidayCalendar.HolidayCalendars;
      const cup = day("2026-11-03");
      expect(yield* isWorkingDay(cup, { country: AU })).toBe(true);
      expect(yield* isWorkingDay(cup, { country: AU, subdivision: "VIC" })).toBe(false);
      const summer = yield* holidaysBetween(day("2026-12-25"), day("2027-01-01"), { country: AU });
      expect(summer.map(({ date }) => date)).toEqual(["2026-12-25", "2027-01-01"]);
      expect(yield* holidaysBetween(day("2027-01-01"), day("2026-12-25"), { country: AU })).toEqual(
        [],
      );
    }),
  );
});

layer(
  Localisation.layer([
    fake,
    {
      identifierSchemes: [{ scheme: "AU.TEST", normalise: (value) => value, validate: () => true }],
    },
  ]),
)("Localisation.layer with a host's override", (it) => {
  it.effect("lets the later locale win", () =>
    Effect.gen(function* () {
      const { parse } = yield* Identifier.IdentifierSchemes;
      expect(Result.isSuccess(parse(identifier("AU.TEST", "not digits")))).toBe(true);
    }),
  );
});

describe("CalendarDate", () => {
  it.each([
    ["2028-02-29", true],
    ["2026-02-29", false],
    ["2026-02-30", false],
    ["2026-13-01", false],
    ["2026-1-01", false],
  ])("%s is a date: %s", (value, valid) => {
    expect(Schema.is(CalendarDate.CalendarDate)(value)).toBe(valid);
  });

  it("is the date in the moment's own time zone", () => {
    const at = DateTime.makeUnsafe("2026-12-31T20:00:00Z");
    expect(CalendarDate.fromDateTime(at)).toBe("2026-12-31");
    expect(
      CalendarDate.fromDateTime(DateTime.makeZonedUnsafe(at, { timeZone: "Australia/Sydney" })),
    ).toBe("2027-01-01");
  });
});
