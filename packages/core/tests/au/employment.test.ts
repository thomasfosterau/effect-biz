/** Unit: when employees are due the Fair Work statements, and the rate for a kilometre. */
import { describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import { expect } from "vite-plus/test";
import * as CarExpenses from "../../src/au/CarExpenses.ts";
import * as InformationStatements from "../../src/au/InformationStatements.ts";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as Decimal from "../../src/Decimal.ts";

const day = (date: string) => CalendarDate.CalendarDate.make(date);

describe("InformationStatements.due", () => {
  const { fairWork, casual, fixedTerm } = InformationStatements;
  const startsOn = day("2024-08-31");
  const permanent = { startsOn, isCasual: false, isFixedTerm: false, isSmallBusiness: false };
  const daysOf = (employment: InformationStatements.Employment, until: string) =>
    Array.map(InformationStatements.due(employment, day(until)), ({ statement, on }) => [
      statement,
      on,
    ]);

  it("is one statement for most, and two for a fixed term", () => {
    expect(daysOf(permanent, "2030-01-01")).toEqual([[fairWork, startsOn]]);
    expect(daysOf({ ...permanent, isFixedTerm: true }, "2030-01-01")).toEqual([
      [fairWork, startsOn],
      [fixedTerm, startsOn],
    ]);
  });

  it("comes again for a casual after 6 months, 12, and each 12 after that", () => {
    expect(daysOf({ ...permanent, isCasual: true }, "2026-08-31")).toEqual([
      [fairWork, startsOn],
      [casual, startsOn],
      [casual, "2025-02-28"],
      [casual, "2025-08-31"],
      [casual, "2026-08-31"],
    ]);
  });

  it("comes again once, after 12 months, in a small business", () => {
    expect(daysOf({ ...permanent, isCasual: true, isSmallBusiness: true }, "2030-01-01")).toEqual([
      [fairWork, startsOn],
      [casual, startsOn],
      [casual, "2025-08-31"],
    ]);
  });
});

describe("CarExpenses.rateOn", () => {
  it.each([
    ["2023-06-30", Option.none()],
    ["2023-07-01", Option.some("0.85")],
    ["2026-06-30", Option.some("0.88")],
    ["2026-07-01", Option.some("0.91")],
    ["2027-06-30", Option.some("0.91")],
    ["2027-07-01", Option.none()],
  ])("goes by the income year of %s", (date, rate) => {
    expect(
      Option.flatMap(CarExpenses.rateOn(day(date)), ({ amount }) => Decimal.format(amount, 2)),
    ).toEqual(rate);
  });
});
