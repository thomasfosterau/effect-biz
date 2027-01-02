/** Unit: Australia's leave rules, against the examples of the Fair Work Ombudsman and the states. */
import { describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { expect } from "vite-plus/test";
import * as Leave from "../../src/au/Leave.ts";
import type * as LongServiceLeave from "../../src/au/LongServiceLeave.ts";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as Country from "../../src/Country.ts";
import * as Currency from "../../src/Currency.ts";
import * as Decimal from "../../src/Decimal.ts";
import * as Employee from "../../src/hr/Employee.ts";
import type * as EmploymentContract from "../../src/hr/EmploymentContract.ts";
import type * as LeaveRules from "../../src/hr/LeaveRules.ts";
import * as LeaveType from "../../src/hr/LeaveType.ts";
import * as Money from "../../src/Money.ts";

const AU = Country.CountryCode.make("AU");
const day = (date: string) => CalendarDate.CalendarDate.make(date);
const text = Schema.encodeSync(Decimal.Decimal);

interface Job {
  readonly hours: string;
  readonly type?: EmploymentContract.EmploymentType;
  readonly state?: LongServiceLeave.State;
  readonly profile?: string;
  readonly country?: string;
}

/** What somebody served in a job, over all of the days asked about. */
const servedIn =
  ({ from, to }: EmploymentContract.Days) =>
  ({ hours, type = "full-time", state, profile, country }: Job): LeaveRules.Served => ({
    from,
    to,
    hours: Decimal.make(hours),
    terms: {
      employmentType: type,
      hours: { perWeek: Decimal.make("38"), pattern: Option.none() },
      pay: {
        per: "hour",
        rate: Money.make(Decimal.make("30"), Currency.make("AUD")),
        award: Option.none(),
      },
      payCalendar: Option.none(),
      leaveProfile: Option.fromUndefinedOr(profile),
      retirementFund: Option.none(),
      probationEndsOn: Option.none(),
      notice: Option.none(),
      region:
        state === undefined
          ? Option.map(Option.fromUndefinedOr(country), (code) => ({
              country: Country.CountryCode.make(code),
            }))
          : Option.some({ country: AU, subdivision: state }),
    },
  });

interface Asked {
  readonly days?: readonly [from: string, to: string];
  readonly jobs: ReadonlyArray<Job>;
  readonly unit?: LeaveType.Unit;
  readonly startsOn?: string;
  readonly endsOn?: string;
  readonly opening?: string;
  readonly taken?: ReadonlyArray<readonly [on: string, amount: string]>;
}

/** What a rule answers, with each amount as text and without what is zero. */
const due = (
  rule: Leave.RuleName,
  {
    days: [from, to] = ["2026-01-01", "2026-12-31"],
    jobs,
    unit = "hour",
    startsOn = "2020-03-30",
    endsOn,
    opening = "0",
    taken = [],
  }: Asked,
) => {
  const days = { from: day(from), to: day(to) };
  return Effect.map(
    Leave.rules[rule]({
      days,
      employment: {
        id: Employee.EmployeeId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
        startsOn: day(startsOn),
        endsOn: Option.map(Option.fromUndefinedOr(endsOn), day),
      },
      country: AU,
      unit,
      served: Array.map(jobs, servedIn(days)),
      opening: Decimal.make(opening),
      entries: Array.map(taken, ([on, amount]) => ({
        on: day(on),
        kind: "taking" as const,
        amount: Decimal.make(`-${amount}`),
      })),
    }),
    (answers) =>
      Array.filter(
        Array.map(answers, ({ kind, on, amount }) => [kind, on, text(amount)] as const),
        ([, , amount]) => amount !== "0",
      ),
  );
};

const accrual = (amount: string, on = "2026-12-31") => ["accrual", on, amount] as const;

describe("annual and personal leave", () => {
  // https://www.fairwork.gov.au/leave/annual-leave and
  // https://www.fairwork.gov.au/leave/sick-and-carers-leave/paid-sick-and-carers-leave
  it.effect.each<readonly [who: string, rule: Leave.RuleName, hours: string, leave: string]>([
    ["Jane, 20 hours a week", "AU.annual", "1040", "80"],
    ["Suzanne, 38 hours over 5 days", "AU.personal", "1976", "76"],
    ["Rebecca, 19 hours a week", "AU.personal", "988", "38"],
  ])("gives %s what the Ombudsman does", ([, rule, hours, leave]) =>
    Effect.gen(function* () {
      expect(yield* due(rule, { jobs: [{ hours }] })).toEqual([accrual(leave)]);
    }),
  );

  it.effect("gives shiftworkers a fifth week, from when their contract says so", () =>
    Effect.gen(function* () {
      const jobs = [{ hours: "988" }, { hours: "988", profile: Leave.SHIFTWORKER }];

      expect(yield* due("AU.annual", { jobs })).toEqual([accrual("171")]);
      expect(yield* due("AU.personal", { jobs })).toEqual([accrual("76")]);
    }),
  );

  it.effect("gives casuals, contractors and who works abroad none", () =>
    Effect.gen(function* () {
      const jobs: ReadonlyArray<Job> = [
        { hours: "520", type: "casual" },
        { hours: "520", type: "contractor" },
        { hours: "520", country: "NZ" },
      ];

      expect(yield* due("AU.annual", { jobs })).toEqual([]);
      expect(yield* due("AU.personal", { jobs })).toEqual([]);
    }),
  );
});

describe("family and domestic violence leave", () => {
  const jobs: ReadonlyArray<Job> = [{ hours: "100", type: "casual" }];
  const unit = "day";

  // https://www.fairwork.gov.au/leave/family-and-domestic-violence-leave/taking-family-domestic-violence-leave
  it.effect("gives Pooja 10 days at once, and 10 again after a year in place of the 6 left", () =>
    Effect.gen(function* () {
      const startsOn = "2025-03-30";

      expect(
        yield* due("AU.family-violence", {
          jobs,
          unit,
          startsOn,
          days: ["2025-03-30", "2025-04-12"],
        }),
      ).toEqual([accrual("10", startsOn)]);
      expect(
        yield* due("AU.family-violence", {
          jobs,
          unit,
          startsOn,
          days: ["2026-03-16", "2026-04-15"],
          opening: "7",
          taken: [
            ["2026-03-20", "1"],
            ["2026-04-01", "2"],
          ],
        }),
      ).toEqual([
        ["forfeiture", "2026-03-30", "6"],
        ["accrual", "2026-03-30", "10"],
      ]);
      expect(
        yield* due("AU.family-violence", {
          jobs,
          unit,
          startsOn,
          days: ["2026-04-16", "2026-05-15"],
        }),
      ).toEqual([]);
    }),
  );

  it.effect(
    "goes through each year of a longer time, and makes up for what was given in advance",
    () =>
      Effect.gen(function* () {
        const answers = yield* due("AU.family-violence", {
          jobs,
          unit,
          startsOn: "2024-02-29",
          days: ["2025-01-01", "2026-12-31"],
          opening: "-1",
          taken: [["2025-06-01", "4"]],
        });

        expect(answers).toEqual([
          ["accrual", "2025-02-28", "11"],
          ["forfeiture", "2026-02-28", "6"],
          ["accrual", "2026-02-28", "10"],
        ]);
      }),
  );

  it.effect("began on 1 August 2023 for who was there already", () =>
    Effect.gen(function* () {
      const answers = yield* due("AU.family-violence", {
        jobs,
        unit,
        startsOn: "2020-09-15",
        days: ["2023-01-01", "2023-12-31"],
      });

      expect(answers).toEqual([
        ["accrual", "2023-08-01", "10"],
        ["forfeiture", "2023-09-15", "10"],
        ["accrual", "2023-09-15", "10"],
      ]);
    }),
  );

  it.effect("is not a contractor's", () =>
    Effect.gen(function* () {
      const contractor = { hours: "100", type: "contractor" } as const;

      expect(yield* due("AU.family-violence", { jobs: [contractor], unit })).toEqual([]);
    }),
  );
});

describe("long service leave", () => {
  // NT: Long Service Leave Act 1981, s 11(5), by the hours of each of five years. QLD:
  // https://www.business.qld.gov.au/running-business/employing/legal-obligations/long-service-leave/entitlements
  it.effect.each<
    readonly [who: string, state: LongServiceLeave.State, hours: string, leave: string]
  >([
    ["hours that changed each year", "NT", "8060", "201.5"],
    ["a casual's 8 years", "QLD", "9600", "160"],
    ["a casual's 10 years", "QLD", "15600", "260"],
    ["a casual's 13 years", "QLD", "18720", "312"],
  ])("gives %s in %s what the state's own example does", ([, state, hours, leave]) =>
    Effect.gen(function* () {
      const jobs: ReadonlyArray<Job> = [{ hours, state, type: "casual" }];

      expect(yield* due("AU.long-service", { jobs })).toEqual([accrual(leave)]);
    }),
  );

  it.effect("goes by each state that somebody worked in", () =>
    Effect.gen(function* () {
      const jobs: ReadonlyArray<Job> = [
        { hours: "600", state: "VIC" },
        { hours: "600", state: "SA" },
      ];

      expect(yield* due("AU.long-service", { jobs })).toEqual([accrual("25")]);
    }),
  );

  it.effect("takes it all back on the last day of who left before any was owed", () =>
    Effect.gen(function* () {
      const left = { startsOn: "2022-03-01", endsOn: "2026-06-30", opening: "130" };
      const taken = [["2026-02-02", "8"]] as const;
      const jobs: ReadonlyArray<Job> = [{ hours: "960", state: "NSW" }];

      expect(yield* due("AU.long-service", { ...left, jobs, taken })).toEqual([
        ["accrual", "2026-06-30", "16"],
        ["forfeiture", "2026-06-30", "138"],
      ]);
      // After five years it depends on why they left, which the rule isn't told.
      expect(
        yield* due("AU.long-service", { ...left, jobs, taken, startsOn: "2021-03-01" }),
      ).toEqual([accrual("16")]);
    }),
  );

  it.effect("refuses a contract that names no state", () =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(due("AU.long-service", { jobs: [{ hours: "76" }] }));

      expect(refused).toMatchObject({ code: "au.no-state" });
      expect(
        yield* due("AU.long-service", { jobs: [{ hours: "76", type: "contractor" }] }),
      ).toEqual([]);
    }),
  );
});

describe("types", () => {
  it.effect("are valid, named apart, and counted in what their rules answer in", () =>
    Effect.gen(function* () {
      const codes = Array.map(Leave.types, ({ code }) => code);
      const named = Array.flatMap(Leave.types, ({ rule }) => (rule === undefined ? [] : [rule]));
      expect(Array.every(Leave.types, Schema.is(LeaveType.CreateInput))).toBe(true);
      expect(Array.dedupe(codes)).toEqual(codes);
      expect(named.toSorted()).toEqual(Record.keys(Leave.rules).toSorted());

      yield* Effect.forEach(
        Array.filter(Leave.types, ({ rule }) => rule !== undefined),
        ({ rule, unit }) =>
          Effect.gen(function* () {
            const name = yield* Effect.fromOption(
              Array.findFirst(Record.keys(Leave.rules), (each) => each === rule),
            );
            const jobs: ReadonlyArray<Job> = [{ hours: "76", state: "WA" }];
            const other = unit === "day" ? "hour" : "day";

            yield* due(name, { jobs, unit });
            expect(yield* Effect.flip(due(name, { jobs, unit: other }))).toMatchObject({
              code: "au.leave-unit",
            });
          }),
        { concurrency: 1 },
      );
    }),
  );
});
