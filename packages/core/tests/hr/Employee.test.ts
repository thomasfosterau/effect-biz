/** Unit: what follows from the days that somebody is employed. */
import { describe, it } from "@effect/vitest";
import * as Option from "effect/Option";
import { expect } from "vite-plus/test";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as Employee from "../../src/hr/Employee.ts";

const day = (on: number) =>
  CalendarDate.CalendarDate.make(`2026-02-${on.toString().padStart(2, "0")}`);
const term = (first: number, last?: number) => ({
  startsOn: day(first),
  endsOn: Option.map(Option.fromUndefinedOr(last), day),
});

describe("an employment", () => {
  it("runs from its first day to its last, both included", () => {
    const statusOn = (on: number, isOnLeave = false) =>
      Employee.statusOn({ ...term(2, 20), isOnLeave }, day(on));
    expect([statusOn(1), statusOn(2), statusOn(20), statusOn(21)]).toEqual([
      "pre-start",
      "active",
      "active",
      "terminated",
    ]);
    // Leave says nothing of a day on which they don't work for the company.
    expect([statusOn(1, true), statusOn(2, true), statusOn(21, true)]).toEqual([
      "pre-start",
      "on-leave",
      "terminated",
    ]);
  });

  it.each([
    [term(2, 10), term(11, 20), false],
    [term(2, 10), term(10, 20), true],
    [term(2), term(20), true],
    [term(2, 10), term(11), false],
    [term(2, 20), term(5, 6), true],
  ])("overlaps another when they share a day (%#)", (one, other, expected) => {
    expect(Employee.overlaps(one, other)).toBe(expected);
    expect(Employee.overlaps(other, one)).toBe(expected);
  });
});
