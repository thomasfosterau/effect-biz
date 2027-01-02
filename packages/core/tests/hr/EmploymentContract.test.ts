/** Unit: which terms of a contract apply on which days. */
import { describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { expect } from "vite-plus/test";
import * as Audit from "../../src/Audit.ts";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as Currency from "../../src/Currency.ts";
import * as Decimal from "../../src/Decimal.ts";
import * as Employee from "../../src/hr/Employee.ts";
import * as EmploymentContract from "../../src/hr/EmploymentContract.ts";
import * as Money from "../../src/Money.ts";
import * as Tenancy from "../../src/Tenancy.ts";

const text = Schema.encodeSync(Decimal.Decimal);

const uuid = "0190a6e4-1c2d-7abc-8def-0123456789ab";
const day = (on: string) => CalendarDate.CalendarDate.make(`2026-${on}`);
const hours = Decimal.make;

const pay = (rate: string): EmploymentContract.Pay => ({
  per: "hour",
  rate: Money.make(Decimal.make(rate), Currency.make("AUD")),
  award: Option.none(),
});
const perWeek = (count: string): EmploymentContract.WorkingHours => ({
  perWeek: Decimal.make(count),
  pattern: Option.none(),
});

const lasting = (startsOn: string, endsOn?: string) => ({
  startsOn: day(startsOn),
  endsOn: Option.map(Option.fromUndefinedOr(endsOn), day),
});

/** A contract from 2 February at 30 an hour for 38 hours, with some variations in order. */
const contractOf = (
  variations: ReadonlyArray<readonly [from: string, changes: EmploymentContract.Changes]>,
  endsOn?: string,
) => ({
  id: EmploymentContract.EmploymentContractId.make(uuid),
  employeeId: Employee.EmployeeId.make(uuid),
  ...lasting("02-02", endsOn),
  terms: {
    employmentType: "full-time" as const,
    hours: perWeek("38"),
    pay: pay("30"),
    payCalendar: Option.none(),
    leaveProfile: Option.none(),
    retirementFund: Option.none(),
    probationEndsOn: Option.none(),
    notice: Option.none(),
    region: Option.none(),
  },
  variations: Array.map(variations, ([from, changes]) => ({
    id: EmploymentContract.VariationId.make(uuid),
    effectiveFrom: day(from),
    changes,
  })),
});

/** Each segment as its days, its rate and its hours. */
const segmentsOf = (
  contract: ReturnType<typeof contractOf>,
  [from, to]: readonly [string, string],
  employment = lasting("02-02"),
) =>
  Array.map(
    EmploymentContract.segmentsOf(contract, employment, { from: day(from), to: day(to) }),
    (segment) =>
      [
        segment.from.slice(5),
        segment.to.slice(5),
        text(segment.terms.pay.rate.amount),
        text(segment.terms.hours.perWeek),
      ].join(" "),
  );

describe("a contract's segments", () => {
  it("split a period at each variation within it", () => {
    const contract = contractOf([
      ["03-01", { pay: pay("31") }],
      ["03-11", { hours: perWeek("20") }],
      ["03-21", { pay: pay("32") }],
      ["04-01", { pay: pay("33") }],
    ]);
    expect(segmentsOf(contract, ["03-01", "03-31"])).toEqual([
      "03-01 03-10 31 38",
      "03-11 03-20 31 20",
      "03-21 03-31 32 20",
    ]);
    // One that starts on the last day has that day.
    expect(segmentsOf(contract, ["03-31", "04-01"])).toEqual([
      "03-31 03-31 32 20",
      "04-01 04-01 33 20",
    ]);
  });

  it("carry a back-dated variation past later ones, but for what those changed", () => {
    const contract = contractOf([
      ["02-10", { hours: perWeek("20"), pay: pay("31") }],
      ["03-01", { pay: pay("32") }],
    ]);
    expect(segmentsOf(contract, ["02-02", "03-31"])).toEqual([
      "02-02 02-09 30 38",
      "02-10 02-28 31 20",
      "03-01 03-31 32 20",
    ]);
  });

  it("go by the last variation of a day, and join where nothing changed after all", () => {
    const contract = contractOf([
      ["03-01", { pay: pay("99") }],
      ["03-01", { pay: pay("30.00") }],
      ["03-10", { pay: pay("31") }],
    ]);
    expect(segmentsOf(contract, ["02-20", "03-31"])).toEqual([
      "02-20 03-09 30 38",
      "03-10 03-31 31 38",
    ]);
  });

  it("cover only the days of the contract and of the employment", () => {
    const contract = contractOf([["03-01", { pay: pay("31") }]], "03-20");
    expect(segmentsOf(contract, ["01-01", "12-31"])).toEqual([
      "02-02 02-28 30 38",
      "03-01 03-20 31 38",
    ]);
    expect(segmentsOf(contract, ["01-01", "12-31"], lasting("02-10", "02-20"))).toEqual([
      "02-10 02-20 30 38",
    ]);
    expect(segmentsOf(contract, ["03-21", "12-31"])).toEqual([]);
    expect(segmentsOf(contract, ["01-01", "02-01"])).toEqual([]);
    expect(EmploymentContract.termsOn(contract, day("03-21"))).toEqual(Option.none());
  });
});

describe("a variation", () => {
  const ids = Array.map(["1", "2", "3"], (last) =>
    EmploymentContract.VariationId.make(uuid.replace(/b$/, last)),
  );
  const contract = new EmploymentContract.EmploymentContract({
    ...contractOf([]),
    companyId: Tenancy.CompanyId.make(uuid),
    audit: new Audit.AuditFields({
      createdAt: DateTime.makeUnsafe("2026-02-01T00:00:00Z"),
      createdBy: "tests",
      updatedAt: DateTime.makeUnsafe("2026-02-01T00:00:00Z"),
      updatedBy: "tests",
      version: 1,
      archivedAt: Option.none(),
    }),
  });
  /** The contract after each variation in turn, and what each changed. */
  const after = (
    steps: ReadonlyArray<readonly [from: string, changes: EmploymentContract.Changes]>,
  ) =>
    Array.reduce(
      Array.zip(steps, ids),
      { next: contract, changed: Array.empty<ReadonlyArray<EmploymentContract.Term>>() },
      ({ next, changed }, [[from, changes], id]) => {
        const step = EmploymentContract.varied(next, { id, effectiveFrom: day(from), changes });
        return { next: step.next, changed: [...changed, step.changed] };
      },
    );

  it("keeps only the terms that it changes, and none that are so already", () => {
    const { next, changed } = after([
      ["03-01", { pay: pay("31"), hours: perWeek("38") }],
      ["04-01", { pay: pay("31.00") }],
    ]);
    expect(changed).toEqual([["pay"], []]);
    expect(Array.map(next.variations, ({ id, changes }) => [id, Struct.keys(changes)])).toEqual([
      [ids[0], ["pay"]],
    ]);
  });

  it("goes in by its day, and after those of the same day", () => {
    const { next } = after([
      ["04-01", { pay: pay("33") }],
      ["03-01", { pay: pay("31") }],
      ["03-01", { pay: pay("32") }],
    ]);
    expect(Array.map(next.variations, ({ id }) => id)).toEqual([ids[1], ids[2], ids[0]]);
  });
});

describe("working hours", () => {
  const long = { monday: hours("9"), tuesday: hours("9") };
  const short = { monday: hours("8") };

  it("repeat week after week, before the first one too", () => {
    // The first week is that of Wednesday 4 February.
    const pattern = { firstWeek: day("02-04"), weeks: [long, short, {}] } as const;
    const on = (date: string) => text(EmploymentContract.hoursOn(pattern, day(date)));
    expect(Array.map(["02-02", "02-03", "02-08", "02-09", "02-10", "02-16", "02-23"], on)).toEqual([
      "9",
      "9",
      "0",
      "8",
      "0",
      "0",
      "9",
    ]);
    expect(Array.map(["01-26", "01-19", "01-13", "01-12"], on)).toEqual(["0", "8", "9", "9"]);
  });

  it("have a pattern that comes to the hours of a week, on average", () => {
    const isValid = (count: string, weeks: readonly [EmploymentContract.Week, ...Array<object>]) =>
      Schema.is(EmploymentContract.WorkingHours)({
        perWeek: Decimal.make(count),
        pattern: Option.some({ firstWeek: day("02-04"), weeks }),
      });
    expect([isValid("13", [long, short]), isValid("18", [long, short])]).toEqual([true, false]);
    expect(isValid("25", [{ monday: hours("25") }])).toBe(false);
  });
});

describe("a contract stored before there were regions", () => {
  it("still decodes, in no region", () => {
    const { terms } = contractOf([]);
    const encoded = Schema.encodeSync(EmploymentContract.Terms)(terms);
    const stored: unknown = Struct.omit(encoded, ["region"]);
    expect(Schema.decodeUnknownSync(EmploymentContract.Terms)(stored)).toEqual(terms);
  });
});
