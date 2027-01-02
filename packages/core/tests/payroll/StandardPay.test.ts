/** Unit: what a contract comes to in a period, split where its pay changes. */
import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";
import * as CalendarDate from "../../src/CalendarDate.ts";
import type * as EmploymentContract from "../../src/hr/EmploymentContract.ts";
import * as Money from "../../src/Money.ts";
import type * as PayCalendar from "../../src/payroll/PayCalendar.ts";
import * as StandardPay from "../../src/payroll/StandardPay.ts";
import { AUD, day, decimal, money, show } from "../catalogue/fixtures.ts";

const termsOf = (
  per: "year" | "hour",
  rate: string,
  pattern: Option.Option<EmploymentContract.WorkPattern> = Option.none(),
) => ({
  pay: { per, rate: money(rate), award: Option.none() },
  hours: { perWeek: decimal("38"), pattern },
});

/** Ten hours on Monday and five on Tuesday. */
const shortWeek = Option.some<EmploymentContract.WorkPattern>({
  firstWeek: day("2027-01-04"),
  weeks: [{ monday: decimal("10"), tuesday: decimal("5") }],
});

const during = (from: string, to: string, terms: ReturnType<typeof termsOf>) => ({
  from: day(from),
  to: day(to),
  terms,
});

/** What some segments come to, for a period from the first of some days to the last. */
const payOf = (
  frequency: PayCalendar.Frequency,
  [from, to]: readonly [string, string],
  segments: ReadonlyArray<ReturnType<typeof during>>,
) =>
  Array.map(
    StandardPay.standardPayOf(segments, {
      frequency,
      period: { from: day(from), to: day(to) },
      rounding: Money.halfEven(AUD),
    }),
    Match.valueTags({
      Salary: ({ from: first, to: last, amount }) => `${first} to ${last}: ${show(amount)}`,
      Hourly: ({ from: first, to: last, rate }) => `${first} to ${last}: ${show(rate)} an hour`,
    }),
  );

describe("standard pay", () => {
  it("is a year's salary over the periods of a year, however long the period is", () => {
    const whole = (frequency: PayCalendar.Frequency, from: string, to: string) =>
      payOf(frequency, [from, to], [during(from, to, termsOf("year", "78000"))]);
    expect([
      whole("weekly", "2027-01-04", "2027-01-10"),
      whole("fortnightly", "2027-01-04", "2027-01-17"),
      whole("four-weekly", "2027-01-04", "2027-01-31"),
      whole("monthly", "2027-02-01", "2027-02-28"),
      whole("monthly", "2027-03-01", "2027-03-31"),
      whole("quarterly", "2027-01-01", "2027-03-31"),
    ]).toEqual([
      ["2027-01-04 to 2027-01-10: 1500 AUD"],
      ["2027-01-04 to 2027-01-17: 3000 AUD"],
      ["2027-01-04 to 2027-01-31: 6000 AUD"],
      ["2027-02-01 to 2027-02-28: 6500 AUD"],
      ["2027-03-01 to 2027-03-31: 6500 AUD"],
      ["2027-01-01 to 2027-03-31: 19500 AUD"],
    ]);
  });

  it("is two parts of the period when the salary changes within it", () => {
    // Seven weekdays, then three.
    expect(
      payOf(
        "fortnightly",
        ["2027-01-04", "2027-01-17"],
        [
          during("2027-01-04", "2027-01-12", termsOf("year", "78000")),
          during("2027-01-13", "2027-01-17", termsOf("year", "83200")),
        ],
      ),
    ).toEqual(["2027-01-04 to 2027-01-12: 2100 AUD", "2027-01-13 to 2027-01-17: 960 AUD"]);
  });

  it("is a share by the hours of the pattern, each part by its own", () => {
    expect(
      payOf(
        "weekly",
        ["2027-01-04", "2027-01-10"],
        [
          during("2027-01-04", "2027-01-04", termsOf("year", "78000", shortWeek)),
          during("2027-01-05", "2027-01-10", termsOf("year", "78000")),
        ],
      ),
    ).toEqual(["2027-01-04 to 2027-01-04: 1000 AUD", "2027-01-05 to 2027-01-10: 1200 AUD"]);
  });

  it("is paid only for the days that are covered", () => {
    expect(
      payOf(
        "weekly",
        ["2027-01-04", "2027-01-10"],
        [during("2027-01-07", "2027-01-10", termsOf("year", "78000"))],
      ),
    ).toEqual(["2027-01-07 to 2027-01-10: 600 AUD"]);
    expect(payOf("weekly", ["2027-01-04", "2027-01-10"], [])).toEqual([]);
  });

  it("is not split, nor rounded twice, where only other terms changed", () => {
    const terms = termsOf("year", "70000");
    expect(
      payOf(
        "weekly",
        ["2027-01-04", "2027-01-10"],
        [
          during("2027-01-04", "2027-01-05", terms),
          during("2027-01-06", "2027-01-10", termsOf("year", "70000")),
        ],
      ),
    ).toEqual(["2027-01-04 to 2027-01-10: 1346.15 AUD"]);
  });

  it("goes by weekdays where a pattern has no hours in the period", () => {
    const everyOtherWeek = Option.some<EmploymentContract.WorkPattern>({
      firstWeek: day("2027-01-04"),
      weeks: [{ monday: decimal("38") }, {}],
    });
    expect(
      payOf(
        "weekly",
        ["2027-01-11", "2027-01-17"],
        [during("2027-01-11", "2027-01-12", termsOf("year", "78000", everyOtherWeek))],
      ),
    ).toEqual(["2027-01-11 to 2027-01-12: 600 AUD"]);
  });

  it("is a rate for each hour, with the hours of the pattern, where pay is by the hour", () => {
    const days = { from: day("2027-01-04"), to: CalendarDate.addDays(day("2027-01-04"), 6) };
    expect(
      StandardPay.standardPayOf([{ ...days, terms: termsOf("hour", "30", shortWeek) }], {
        frequency: "weekly",
        period: days,
        rounding: Money.halfEven(AUD),
      }),
    ).toEqual([
      {
        _tag: "Hourly",
        ...days,
        rate: money("30"),
        ordinaryHours: decimal("15"),
        perWeek: decimal("38"),
      },
    ]);
  });
});
