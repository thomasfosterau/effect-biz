/** Unit: which templates are for somebody, and when the tasks of a checklist are due. */
import { describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { expect } from "vite-plus/test";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as Checklist from "../../src/hr/Checklist.ts";
import * as ChecklistTemplate from "../../src/hr/ChecklistTemplate.ts";
import * as Department from "../../src/hr/Department.ts";
import * as Position from "../../src/hr/Position.ts";

const uuid = (last: number) => `0190a6e4-1c2d-7abc-8def-00000000000${last}`;
const day = (on: string) => CalendarDate.CalendarDate.make(on);

describe("a template", () => {
  it("is for who is in its department or a part of it, and holds its position", () => {
    const sales = Department.DepartmentId.make(uuid(1));
    const shop = Department.DepartmentId.make(uuid(2));
    const clerk = Position.PositionId.make(uuid(3));
    const isFor = (
      given: { readonly departmentId?: typeof sales; readonly positionId?: typeof clerk },
      place: Partial<ChecklistTemplate.Place> = {},
    ) =>
      ChecklistTemplate.isFor(
        {
          departmentId: Option.fromUndefinedOr(given.departmentId),
          positionId: Option.fromUndefinedOr(given.positionId),
        },
        { departmentIds: [], positionId: Option.none(), ...place },
      );
    const inShop = { departmentIds: [shop, sales] };
    expect([isFor({}), isFor({ departmentId: sales }), isFor({ positionId: clerk })]).toEqual([
      true,
      false,
      false,
    ]);
    expect(isFor({ departmentId: sales }, inShop)).toBe(true);
    expect(isFor({ departmentId: sales, positionId: clerk }, inShop)).toBe(false);
    expect(
      isFor(
        { departmentId: sales, positionId: clerk },
        { ...inShop, positionId: Option.some(clerk) },
      ),
    ).toBe(true);
  });
});

describe("a checklist's tasks", () => {
  const task = (last: number, dueAfter: number, outcome?: Checklist.Outcome["kind"]) => ({
    id: Checklist.ChecklistTaskId.make(uuid(last)),
    title: "Order a laptop",
    role: "it",
    dueAfter,
    documents: [],
    outcome: Option.map(Option.fromUndefinedOr(outcome), (kind) => ({
      kind,
      at: DateTime.makeUnsafe("2026-01-01T00:00:00Z"),
      by: "tests",
    })),
  });
  const list = (tasks: Checklist.Checklist["tasks"], isCancelled = false) => ({
    basisOn: day("2026-03-02"),
    isCancelled,
    tasks,
  });

  it("are overdue from the day after they are due, until something comes of them", () => {
    const some = list([task(1, 0), task(2, -3, "done"), task(3, -2), task(4, -5, "not-needed")]);
    const overdueOn = (on: string) =>
      Array.map(Checklist.overdueTasks(some, day(on)), ({ dueAfter }) => dueAfter);
    expect(Array.map(["2026-02-28", "2026-03-01", "2026-03-03"], overdueOn)).toEqual([
      [],
      [-2],
      [0, -2],
    ]);
    expect(Checklist.nextDue(some)).toEqual(Option.some("2026-02-28"));
  });

  it("are due no more once they are done, or the checklist is cancelled", () => {
    expect(Checklist.nextDue(list([task(1, 0, "done")]))).toEqual(Option.none());
    expect(Checklist.nextDue(list([task(1, 0)], true))).toEqual(Option.none());
    expect(Checklist.overdueTasks(list([task(1, 0)], true), day("2027-01-01"))).toEqual([]);
  });
});
