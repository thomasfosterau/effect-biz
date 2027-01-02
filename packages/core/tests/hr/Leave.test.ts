/** Unit: the hours that leave builds up on, what an accrual puts right, and what leave is worth. */
import { describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { expect } from "vite-plus/test";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as Country from "../../src/Country.ts";
import * as Currency from "../../src/Currency.ts";
import * as Decimal from "../../src/Decimal.ts";
import * as Employee from "../../src/hr/Employee.ts";
import * as EmploymentContract from "../../src/hr/EmploymentContract.ts";
import * as LeaveEntry from "../../src/hr/LeaveEntry.ts";
import * as LeaveRules from "../../src/hr/LeaveRules.ts";
import * as Money from "../../src/Money.ts";
import * as Rounding from "../../src/Rounding.ts";

const AUD = Currency.make("AUD");
const text = Schema.encodeSync(Decimal.Decimal);
/** A day of February 2026, which began on a Sunday. */
const day = (date: string) => CalendarDate.CalendarDate.make(`2026-02-${date}`);

const plain = (perWeek: string): EmploymentContract.WorkingHours => ({
  perWeek: Decimal.make(perWeek),
  pattern: Option.none(),
});

/** Nine days in two weeks: 38 hours a week, by a pattern from Monday the 2nd. */
const nineDays: EmploymentContract.WorkingHours = {
  perWeek: Decimal.make("36"),
  pattern: Option.some({
    firstWeek: day("02"),
    weeks: [
      {
        monday: Decimal.make("8"),
        tuesday: Decimal.make("8"),
        wednesday: Decimal.make("8"),
        thursday: Decimal.make("8"),
        friday: Decimal.make("8"),
      },
      {
        monday: Decimal.make("8"),
        tuesday: Decimal.make("8"),
        wednesday: Decimal.make("8"),
        thursday: Decimal.make("8"),
      },
    ],
  }),
};

const pay = (per: "hour" | "year", rate: string): EmploymentContract.Pay => ({
  per,
  rate: Money.make(Decimal.make(rate), AUD),
  award: Option.none(),
});

const segment = (
  from: string,
  to: string,
  hours: EmploymentContract.WorkingHours,
): EmploymentContract.Segment => ({
  employeeId: Employee.EmployeeId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
  contractId: EmploymentContract.EmploymentContractId.make("0190a6e4-1c2d-7abc-8def-0123456789ac"),
  from: day(from),
  to: day(to),
  terms: {
    employmentType: "full-time",
    hours,
    pay: pay("hour", "30"),
    payCalendar: Option.none(),
    leaveProfile: Option.none(),
    retirementFund: Option.none(),
    probationEndsOn: Option.none(),
    notice: Option.none(),
    region: Option.none(),
  },
});

const hoursOf = (served: ReadonlyArray<LeaveRules.Served>) =>
  Array.map(served, ({ hours }) => text(hours));

const taken = (date: string, amount: string, unit: "hour" | "day"): LeaveRules.Away => ({
  on: day(date),
  amount: Decimal.make(`-${amount}`),
  unit,
});

const entry = (
  kind: LeaveEntry.Kind,
  date: string,
  amount: string,
): Pick<LeaveEntry.LeaveEntry, "kind" | "on" | "amount"> => ({
  kind,
  on: day(date),
  amount: Decimal.make(amount),
});

describe("the hours that leave builds up on", () => {
  it("are the contract's, by its pattern or a fifth of the week from Monday to Friday", () => {
    const segments = [segment("01", "08", plain("38")), segment("09", "15", nineDays)];
    expect(hoursOf(LeaveRules.servedOn(segments, Option.none(), []))).toEqual(["38", "32"]);
  });

  it("leave out leave that doesn't count, and are never less than zero", () => {
    const segments = [segment("02", "08", nineDays), segment("09", "15", nineDays)];
    const away = [
      taken("03", "1", "day"),
      taken("04", "3.5", "hour"),
      taken("13", "1", "day"), // the Friday that is not worked
      taken("16", "1", "day"),
    ];
    expect(hoursOf(LeaveRules.servedOn(segments, Option.none(), away))).toEqual(["28.5", "32"]);
    const all = [taken("09", "50", "hour")];
    expect(hoursOf(LeaveRules.servedOn(segments, Option.none(), all))).toEqual(["40", "0"]);
  });

  it("are those that payroll gives, as they are, by the terms of their day", () => {
    const segments = [segment("02", "08", nineDays), segment("09", "15", nineDays)];
    const worked = Array.map(["03", "08", "09"], (date) => ({
      on: day(date),
      hours: Decimal.make("10"),
    }));
    expect(
      hoursOf(LeaveRules.servedOn(segments, Option.some(worked), [taken("03", "1", "day")])),
    ).toEqual(["20", "10"]);
  });
});

describe("what accruing some days again records", () => {
  const shown = (corrections: ReadonlyArray<LeaveRules.Correction>) =>
    Array.map(corrections, ({ kind, on, amount }) => `${on.slice(8)} ${kind} ${text(amount)}`);

  it("is the difference, by the day and the kind, and nothing where there is none", () => {
    const due: ReadonlyArray<LeaveRules.Due> = [
      { kind: "accrual", on: day("15"), amount: Decimal.make("5") },
      { kind: "accrual", on: day("15"), amount: Decimal.make("1") },
      { kind: "forfeiture", on: day("03"), amount: Decimal.make("2") },
    ];
    const first = LeaveRules.correctionsOf([], due);
    expect(shown(first)).toEqual(["03 forfeiture -2", "15 accrual 6"]);
    expect(LeaveRules.correctionsOf(first, due)).toEqual([]);
    expect(
      shown(
        LeaveRules.correctionsOf(
          [entry("accrual", "15", "4"), entry("accrual", "15", "3"), entry("accrual", "10", "1")],
          due,
        ),
      ),
    ).toEqual(["03 forfeiture -2", "10 accrual -1", "15 accrual -1"]);
    expect(shown(LeaveRules.correctionsOf(first, []))).toEqual([
      "03 forfeiture 2",
      "15 accrual -6",
    ]);
  });

  it.effect("is, by a rule in proportion, a part of the hours of every segment", () =>
    Effect.gen(function* () {
      const rule = LeaveRules.proportional({
        leave: Decimal.make("1"),
        per: Decimal.make("30"),
        rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 4 }),
      });
      const segments = [segment("02", "08", plain("38")), segment("09", "15", plain("20"))];
      const due = yield* rule({
        days: { from: day("02"), to: day("15") },
        employment: {
          id: Employee.EmployeeId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
          startsOn: day("02"),
          endsOn: Option.none(),
        },
        country: Country.CountryCode.make("AU"),
        unit: "hour",
        served: LeaveRules.servedOn(segments, Option.none(), []),
        opening: Decimal.zero,
        entries: [],
      });
      expect(due).toEqual([{ kind: "accrual", on: day("15"), amount: Decimal.make("1.9333") }]);
    }),
  );
});

describe("a balance", () => {
  it("is at its lowest at the end of a day, whatever the order within one", () => {
    const later = [
      entry("accrual", "20", "5"),
      entry("taking", "10", "-4"),
      entry("taking", "20", "-6"),
    ];
    expect(text(LeaveEntry.lowestFrom(Decimal.make("7"), later))).toBe("2");
    expect(text(LeaveEntry.lowestFrom(Decimal.make("1"), []))).toBe("1");
  });

  it("is worth the hours or the days of it, by the hour or by a 52nd of a salary", () => {
    const worth = (
      unit: "hour" | "day",
      hours: EmploymentContract.WorkingHours,
      paid: EmploymentContract.Pay,
    ) =>
      Option.map(
        LeaveEntry.valueOf(
          { amount: Decimal.make("10"), unit },
          { hours, pay: paid },
          Money.halfEven(AUD),
        ),
        ({ amount }) => text(amount),
      );
    expect([
      worth("hour", plain("38"), pay("hour", "30")),
      worth("day", plain("38"), pay("hour", "30")), // 7.6 hours a day
      worth("day", nineDays, pay("hour", "30")), // 8 hours a day
      worth("hour", plain("38"), pay("year", "98800")), // 50 an hour
      worth("day", plain("38"), pay("year", "98800")), // 380 a day
      worth("day", nineDays, pay("year", "93600")), // 400 a day
      worth("hour", plain("0"), pay("year", "98800")),
    ]).toEqual([
      Option.some("300"),
      Option.some("2280"),
      Option.some("2400"),
      Option.some("500"),
      Option.some("3800"),
      Option.some("4000"),
      Option.none(),
    ]);
  });
});
