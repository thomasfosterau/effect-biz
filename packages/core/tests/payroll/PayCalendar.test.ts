/** Unit: which periods a pay calendar comes to. */
import { it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import { counterexample } from "../../../../tests/properties.ts";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as PayCalendar from "../../src/payroll/PayCalendar.ts";
import { day } from "../catalogue/fixtures.ts";

const listed = (
  frequency: PayCalendar.Frequency,
  startsOn: string,
  [from, to]: readonly [string, string],
  paymentOffset = 0,
) =>
  Array.map(
    PayCalendar.periodsBetween(
      { frequency, startsOn: day(startsOn), paymentOffset },
      { from: day(from), to: day(to) },
    ),
    (period) => `${period.number}: ${period.from} to ${period.to}, ${period.paidOn}`,
  );

const Case = Schema.Struct({
  frequency: PayCalendar.Frequency,
  first: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1500 })),
  later: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1500 })),
});

describe("the periods of a pay calendar", () => {
  it("go on by the week over the end of a year, leap or not", () => {
    expect(listed("weekly", "2026-07-06", ["2026-12-28", "2027-01-04"], 2)).toEqual([
      "26: 2026-12-28 to 2027-01-03, 2027-01-05",
      "27: 2027-01-04 to 2027-01-10, 2027-01-12",
    ]);
    expect(listed("fortnightly", "2028-02-21", ["2028-03-05", "2028-03-06"])).toEqual([
      "1: 2028-02-21 to 2028-03-05, 2028-03-05",
      "2: 2028-03-06 to 2028-03-19, 2028-03-19",
    ]);
    expect(listed("fortnightly", "2027-02-22", ["2027-03-07", "2027-03-08"])).toEqual([
      "1: 2027-02-22 to 2027-03-07, 2027-03-07",
      "2: 2027-03-08 to 2027-03-21, 2027-03-21",
    ]);
    expect(listed("four-weekly", "2027-12-06", ["2028-01-31", "2028-02-28"])).toEqual([
      "3: 2028-01-31 to 2028-02-27, 2028-02-27",
      "4: 2028-02-28 to 2028-03-26, 2028-03-26",
    ]);
  });

  it("go on by the month over the end of a year, leap or not", () => {
    expect(listed("monthly", "2027-01-01", ["2027-12-31", "2028-02-29"], -14)).toEqual([
      "12: 2027-12-01 to 2027-12-31, 2027-12-17",
      "13: 2028-01-01 to 2028-01-31, 2028-01-17",
      "14: 2028-02-01 to 2028-02-29, 2028-02-15",
    ]);
    expect(listed("quarterly", "2026-10-01", ["2026-12-31", "2027-04-01"])).toEqual([
      "1: 2026-10-01 to 2026-12-31, 2026-12-31",
      "2: 2027-01-01 to 2027-03-31, 2027-03-31",
      "3: 2027-04-01 to 2027-06-30, 2027-06-30",
    ]);
  });

  it("come back to the day they began on after a shorter month", () => {
    expect(listed("monthly", "2026-12-31", ["2026-12-31", "2027-04-30"])).toEqual([
      "1: 2026-12-31 to 2027-01-30, 2027-01-30",
      "2: 2027-01-31 to 2027-02-27, 2027-02-27",
      "3: 2027-02-28 to 2027-03-30, 2027-03-30",
      "4: 2027-03-31 to 2027-04-29, 2027-04-29",
      "5: 2027-04-30 to 2027-05-30, 2027-05-30",
    ]);
    expect(listed("quarterly", "2027-11-30", ["2028-02-28", "2028-02-29"])).toEqual([
      "1: 2027-11-30 to 2028-02-28, 2028-02-28",
      "2: 2028-02-29 to 2028-05-29, 2028-05-29",
    ]);
  });

  it("are none before the first", () => {
    expect(listed("weekly", "2026-07-06", ["2026-06-01", "2026-07-05"])).toEqual([]);
    expect(listed("weekly", "2026-07-06", ["2026-06-01", "2026-07-06"])).toHaveLength(1);
    const calendar = {
      frequency: "monthly",
      startsOn: day("2026-07-06"),
      paymentOffset: 0,
    } as const;
    expect(PayCalendar.periodOn(calendar, day("2026-07-05"))).toEqual(Option.none());
  });

  it.effect("follow each other without a gap, whatever a calendar starts on", () =>
    Effect.gen(function* () {
      const failure = yield* counterexample(
        Arbitrary.schema(Case),
        ({ frequency, first, later }) => {
          const startsOn = CalendarDate.addDays(day("2027-01-01"), first);
          const on = CalendarDate.addDays(startsOn, later);
          const calendar = { frequency, startsOn, paymentOffset: 0 };
          const periods = PayCalendar.periodsBetween(calendar, { from: startsOn, to: on });
          const starts = [startsOn, ...Array.map(periods, ({ to }) => CalendarDate.addDays(to, 1))];

          return (
            Array.every(
              periods,
              ({ number, from, to }, index) =>
                number === index + 1 && from === starts[index] && from <= to,
            ) &&
            Option.exists(
              PayCalendar.periodOn(calendar, on),
              ({ number, from, to }) => number === periods.length && from <= on && on <= to,
            )
          );
        },
      );
      expect(failure).toEqual(Option.none());
    }),
  );
});
