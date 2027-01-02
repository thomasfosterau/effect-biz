/** Unit: which days leave is taken for, how much of it, whether there is enough, and who may ask. */
import { describe, it, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { expect } from "vite-plus/test";
import * as BizError from "../../src/BizError.ts";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as Currency from "../../src/Currency.ts";
import * as Decimal from "../../src/Decimal.ts";
import type * as EmploymentContract from "../../src/hr/EmploymentContract.ts";
import * as LeaveRequest from "../../src/hr/LeaveRequest.ts";
import * as LeaveRequests from "../../src/hr/LeaveRequests.ts";
import * as Money from "../../src/Money.ts";
import * as ApprovalRequest from "../../src/workflow/ApprovalRequest.ts";
import { as } from "../catalogue/fixtures.ts";
import { services } from "./fixtures.ts";

const uuid = "0190a6e4-1c2d-7abc-8def-0123456789ab";
const text = Schema.encodeSync(Decimal.Decimal);
/** A day of February 2026, which began on a Sunday. */
const day = (date: string) => CalendarDate.CalendarDate.make(`2026-02-${date}`);

const rostered = (
  from: string,
  to: string,
  hours: EmploymentContract.WorkingHours,
  holidays: ReadonlyArray<string> = [],
): LeaveRequest.Rostered => ({
  from: day(from),
  to: day(to),
  holidays: Array.map(holidays, day),
  terms: {
    employmentType: "full-time",
    hours,
    pay: {
      per: "hour",
      rate: Money.make(Decimal.make("30"), Currency.make("AUD")),
      award: Option.none(),
    },
    payCalendar: Option.none(),
    leaveProfile: Option.none(),
    retirementFund: Option.none(),
    probationEndsOn: Option.none(),
    notice: Option.none(),
    region: Option.none(),
  },
});

const weekdays: EmploymentContract.WorkingHours = {
  perWeek: Decimal.make("38"),
  pattern: Option.none(),
};

/** Saturdays, and every second Monday from the 2nd. */
const shop: EmploymentContract.WorkingHours = {
  perWeek: Decimal.make("9"),
  pattern: Option.some({
    firstWeek: day("02"),
    weeks: [
      { monday: Decimal.make("6"), saturday: Decimal.make("6") },
      { saturday: Decimal.make("6") },
    ],
  }),
};

const shown = (days: ReadonlyArray<Pick<LeaveRequest.DayAway, "on" | "hours">>) =>
  Array.map(days, ({ on, hours }) => `${on.slice(8)}: ${text(hours)}`);

describe("the status of a request", () => {
  it("is what was done last, whatever was done before it", () => {
    const mark = Option.some({ at: DateTime.makeUnsafe("2026-02-02T00:00:00Z"), by: "kim" });
    const none = { submission: Option.none(), approved: Option.none(), rejected: Option.none() };
    const draft = { ...none, taken: Option.none(), cancelled: Option.none() };
    const approved = { ...draft, approved: mark };
    const requestId = ApprovalRequest.RequestId.make(uuid);
    const submission = Option.map(mark, (by) => ({ requestId, ...by }));
    const taken = Option.map(mark, (by) => ({ ...by, source: Option.none() }));
    const states = [
      draft,
      { ...draft, submission },
      { ...draft, rejected: mark },
      approved,
      { ...approved, taken },
      { ...approved, cancelled: mark },
      { ...draft, rejected: mark, cancelled: mark },
    ];
    expect(Array.map(states, LeaveRequest.statusOf)).toEqual([
      "draft",
      "submitted",
      "rejected",
      "approved",
      "taken",
      "cancelled",
      "cancelled",
    ]);
  });
});

describe("the days that leave is taken for", () => {
  it("are those worked, by the terms of each, without public holidays", () => {
    const worked = LeaveRequest.workedOn([
      rostered("05", "10", weekdays, ["09"]),
      rostered("14", "21", shop, ["14"]),
    ]);
    expect(shown(worked)).toEqual(["05: 7.6", "06: 7.6", "10: 7.6", "16: 6", "21: 6"]);
  });

  const worked = LeaveRequest.workedOn([rostered("05", "06", weekdays)]);
  const amounts = (
    unit: "hour" | "day",
    ...partDays: ReadonlyArray<readonly [on: string, hours: string]>
  ) =>
    Result.map(
      LeaveRequest.awayOn(
        worked,
        Array.map(partDays, ([on, hours]) => ({ on: day(on), hours: Decimal.make(hours) })),
        unit,
      ),
      Array.map(({ amount }) => text(amount)),
    );

  it("take their hours of it, or a part of a day, to six digits", () => {
    expect(amounts("hour", ["06", "2.5"])).toEqual(Result.succeed(["7.6", "2.5"]));
    expect(amounts("day", ["06", "3.8"])).toEqual(Result.succeed(["1", "0.5"]));
    expect(amounts("day", ["05", "1"])).toEqual(Result.succeed(["0.131579", "1"]));
  });

  it("have no part that is longer than the day, or of a day that is not worked", () => {
    expect(amounts("hour", ["06", "7.6"])).toEqual(Result.succeed(["7.6", "7.6"]));
    expect(amounts("hour", ["06", "7.7"])).toEqual(Result.fail("2026-02-06"));
    expect(amounts("hour", ["07", "1"])).toEqual(Result.fail("2026-02-07"));
  });
});

describe("how much leave is lacking", () => {
  const away = Array.map(["05", "06"], (on) => ({
    on: day(on),
    hours: Decimal.make("8"),
    amount: Decimal.make("8"),
  }));
  const lacking = (balance: string, ...changes: ReadonlyArray<readonly [string, string]>) =>
    Option.map(
      LeaveRequest.lacking(
        Decimal.make(balance),
        Array.map(changes, ([on, amount]) => ({ on: day(on), amount: Decimal.make(amount) })),
        away,
      ),
      text,
    );

  it("counts what builds up before each day, and what is taken after the last", () => {
    expect(lacking("16")).toEqual(Option.none());
    expect(lacking("15")).toEqual(Option.some("1"));
    expect(lacking("8", ["06", "8"])).toEqual(Option.none());
    expect(lacking("8", ["07", "8"])).toEqual(Option.some("8"));
    expect(lacking("16", ["20", "-4"])).toEqual(Option.some("4"));
  });
});

layer(services, { buildPerTest: true })("the leave request service", (it) => {
  const input = {
    employeeId: uuid,
    leaveTypeId: uuid,
    from: "2026-02-05",
    to: "2026-02-06",
  };
  const create = (changes: Partial<typeof LeaveRequest.CreateInput.Encoded>) =>
    Effect.gen(function* () {
      const decoded = yield* Schema.decodeEffect(Schema.Struct(LeaveRequest.CreateInput.fields))({
        ...input,
        ...changes,
      });
      const requests = yield* LeaveRequests.LeaveRequests;
      return yield* requests.create(decoded);
    }).pipe(as("ana"), Effect.result, Effect.map(Result.isSuccess));

  it.effect("takes days in order, of a year at most, and each part day once and among them", () =>
    Effect.gen(function* () {
      const part = (on: string) => ({ on, hours: "2" });
      expect(yield* create({ partDays: [part("2026-02-05")] })).toBe(true);
      expect(yield* create({ to: "2026-02-04" })).toBe(false);
      expect(yield* create({ to: "2027-02-05" })).toBe(true);
      expect(yield* create({ to: "2027-02-06" })).toBe(false);
      expect(yield* create({ partDays: [part("2026-02-07")] })).toBe(false);
      expect(yield* create({ partDays: [part("2026-02-05"), part("2026-02-05")] })).toBe(false);
      expect(yield* create({ partDays: [{ on: "2026-02-05", hours: "0" }] })).toBe(false);
    }),
  );

  it.effect("tells those who may not act for anybody nothing of whether a request exists", () =>
    Effect.gen(function* () {
      const id = LeaveRequest.LeaveRequestId.make(uuid);
      const unasked = () => Effect.die("It was asked");
      const requests = yield* LeaveRequests.make({
        create: unasked,
        update: unasked,
        submit: unasked,
        revise: unasked,
        cancel: unasked,
        confirm: unasked,
        find: unasked,
        calendar: unasked,
        get: () => Effect.fail(new BizError.NotFound({ entity: LeaveRequest.ENTITY, id })),
      });
      const refusal = Effect.map(Effect.flip(requests.cancel(id)), ({ _tag }) => _tag);
      expect(yield* refusal.pipe(as("lee"))).toBe("Forbidden");
      expect(yield* refusal.pipe(as("ana"))).toBe("NotFound");
    }),
  );
});
