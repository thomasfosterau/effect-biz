import { layer } from "@effect/vitest";
import * as Checklist from "@thomasfosterau/effect-biz/hr/Checklist";
import * as ChecklistEvent from "@thomasfosterau/effect-biz/hr/ChecklistEvent";
import * as Checklists from "@thomasfosterau/effect-biz/hr/Checklists";
import * as ChecklistTemplates from "@thomasfosterau/effect-biz/hr/ChecklistTemplates";
import type * as ChecklistTemplate from "@thomasfosterau/effect-biz/hr/ChecklistTemplate";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import { expect } from "vite-plus/test";
import { handleAll, refusalOf, takeEvents } from "../sales/fixtures.ts";
import * as HrSubscriber from "../../src/hr/HrSubscriber.ts";
import type { On } from "../databases.ts";
import {
  day,
  hire,
  idsOf,
  inCompany,
  type Needs,
  newDepartment,
  newPosition,
  servicesOn,
} from "./fixtures.ts";

const task = (title: string, dueAfter: number, documents: ReadonlyArray<string> = []) => ({
  title,
  role: "hr",
  dueAfter,
  documents,
});

/** Creates a template that is named as given, with one task unless it says otherwise. */
const newTemplate = (name: string, input: Partial<ChecklistTemplate.CreateInput> = {}) =>
  ChecklistTemplates.ChecklistTemplates.use((templates) =>
    templates.create({ kind: "onboarding", tasks: [task("Say hello", 0)], ...input, name }),
  );

const follow = Effect.flatMap(HrSubscriber.followEmployees, handleAll);

/** Somebody's checklists, each as its name, where it stands and when it is next due. */
const listsOf = (employeeId: Employee.EmployeeId) =>
  Effect.map(
    Checklists.Checklists.use((checklists) => checklists.find({ employeeIds: [employeeId] })),
    ({ items }) =>
      Array.sort(
        Array.map(items, (each) =>
          [each.name, Checklist.statusOf(each), ...Option.toArray(each.nextDueOn)].join(" "),
        ),
        O.String,
      ),
  );

/** Every rule of stored checklists, on one database. It is 1 January 1970 in Sydney as each begins. */
export const checklistSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`checklists, ${name}`, (it) => {
    const test = <Refusal>(label: string, run: () => Effect.Effect<void, Refusal, Needs>) =>
      it.effect(label, (ctx) => Effect.andThen(guard(ctx), inCompany(Effect.suspend(run))));

    test("start when somebody is hired, from the templates that are for where they are", () =>
      Effect.gen(function* () {
        const templates = yield* ChecklistTemplates.ChecklistTemplates;
        const sales = yield* newDepartment("sales");
        const shop = yield* newDepartment("shop", { parentId: sales.id });
        const clerk = yield* newPosition("Clerk");
        const old = yield* newTemplate("Old");
        yield* templates.archive(old.id);
        yield* newTemplate("All", { tasks: [task("Say hello", 0), task("Order a laptop", -7)] });
        yield* newTemplate("Sales", { departmentId: sales.id });
        yield* newTemplate("Clerks", { positionId: clerk.id });
        yield* newTemplate("Goodbye", { kind: "offboarding" });
        const ana = yield* hire("ana", {
          startsOn: day("1970-02-02"),
          departmentId: Option.some(shop.id),
        });
        const lee = yield* hire("lee", {
          startsOn: day("1970-02-02"),
          positionId: Option.some(clerk.id),
        });
        yield* follow;
        expect(yield* listsOf(ana.id)).toEqual(["All open 1970-01-26", "Sales open 1970-02-02"]);
        expect(yield* listsOf(lee.id)).toEqual(["All open 1970-01-26", "Clerks open 1970-02-02"]);
        const started = yield* takeEvents({ Started: ChecklistEvent.Started });
        expect(started.length).toBe(4);
      }));

    test("follow the first and the last day, and end when the leaving is off", () =>
      Effect.gen(function* () {
        const employees = yield* Employees.Employees;
        yield* newTemplate("Hello");
        yield* newTemplate("Goodbye", { kind: "offboarding" });
        const { id } = yield* hire("ana", { startsOn: day("1970-02-02") });
        yield* follow;
        yield* employees.update(id, { startsOn: day("1970-02-09") });
        yield* employees.terminate(id, { endsOn: day("1970-06-30") });
        yield* follow;
        expect(yield* listsOf(id)).toEqual(["Goodbye open 1970-06-30", "Hello open 1970-02-09"]);
        yield* employees.terminate(id, { endsOn: day("1970-07-31") });
        yield* follow;
        expect(yield* listsOf(id)).toEqual(["Goodbye open 1970-07-31", "Hello open 1970-02-09"]);
        yield* employees.reinstate(id);
        yield* follow;
        expect(yield* listsOf(id)).toEqual(["Goodbye cancelled", "Hello open 1970-02-09"]);
        // Events that come late start one list, not one for each.
        yield* employees.terminate(id, { endsOn: day("1970-08-31") });
        yield* employees.reinstate(id);
        yield* employees.terminate(id, { endsOn: day("1970-09-30") });
        yield* follow;
        expect(yield* listsOf(id)).toEqual([
          "Goodbye cancelled",
          "Goodbye open 1970-09-30",
          "Hello open 1970-02-09",
        ]);
        yield* employees.archive(id);
        yield* follow;
        expect(yield* listsOf(id)).toEqual([
          "Goodbye cancelled",
          "Goodbye cancelled",
          "Hello cancelled",
        ]);
      }));

    test("are done task by task, each with its documents", () =>
      Effect.gen(function* () {
        const checklists = yield* Checklists.Checklists;
        const { id: employeeId } = yield* hire("ana", { startsOn: day("1970-01-05") });
        const { id: templateId } = yield* newTemplate("Hello", {
          tasks: [task("Collect forms", -3, ["Tax form", "Bank details"]), task("Tour", 0)],
        });
        const list = yield* checklists.start({ employeeId, templateId });
        const taskOf = (title: string) =>
          Effect.map(
            Effect.fromOption(Array.findFirst(list.tasks, (each) => each.title === title)),
            ({ id }) => id,
          );
        const forms = yield* taskOf("Collect forms");
        const tour = yield* taskOf("Tour");
        yield* takeEvents(ChecklistEvent);
        expect(
          yield* refusalOf(checklists.complete(list.id, forms, { documents: ["Tax form"] })),
        ).toBe("hr.documents-missing");
        yield* checklists.complete(list.id, forms, { documents: ["Bank details", "Tax form"] });
        const after = yield* checklists.waive(list.id, tour);
        expect(Checklist.statusOf(after)).toBe("done");
        // To say so again changes nothing.
        expect(yield* checklists.waive(list.id, tour)).toEqual(after);
        expect(yield* checklists.get(list.id)).toEqual(after);
        expect(yield* refusalOf(checklists.cancel(list.id))).toBe("InvalidTransition");
        const reopened = yield* checklists.reopen(list.id, tour);
        expect(reopened.nextDueOn).toEqual(Option.some("1970-01-05"));
        yield* checklists.cancel(list.id);
        expect(yield* refusalOf(checklists.complete(list.id, tour))).toBe("InvalidTransition");
        const events = yield* takeEvents(ChecklistEvent);
        expect(Array.map(events, ({ type }) => type.replace("hr.checklist.", ""))).toEqual([
          "task-completed",
          "task-waived",
          "completed",
          "task-reopened",
          "cancelled",
        ]);
      }));

    test("start by hand once at a time, from an active template", () =>
      Effect.gen(function* () {
        const checklists = yield* Checklists.Checklists;
        const templates = yield* ChecklistTemplates.ChecklistTemplates;
        const { id: employeeId } = yield* hire("ana");
        const { id: templateId } = yield* newTemplate("Hello");
        const { id: leaving } = yield* newTemplate("Goodbye", { kind: "offboarding" });
        const start = checklists.start({ employeeId, templateId });
        const { id } = yield* start;
        expect(yield* refusalOf(start)).toBe("hr.checklist-open");
        expect(yield* refusalOf(checklists.start({ employeeId, templateId: leaving }))).toBe(
          "hr.not-terminated",
        );
        yield* checklists.cancel(id);
        yield* templates.archive(templateId);
        expect(yield* refusalOf(start)).toBe("ValidationError");
      }));

    test("are found by what is overdue, and keep their tasks when the template changes", () =>
      Effect.gen(function* () {
        const checklists = yield* Checklists.Checklists;
        const templates = yield* ChecklistTemplates.ChecklistTemplates;
        const { id: templateId } = yield* newTemplate("Hello");
        const start = (employeeId: Employee.EmployeeId) =>
          checklists.start({ employeeId, templateId });
        const ana = yield* start((yield* hire("ana", { startsOn: day("1970-01-05") })).id);
        const lee = yield* start((yield* hire("lee", { startsOn: day("1970-01-06") })).id);
        const found = (query: Checklist.ChecklistQuery) =>
          Effect.map(checklists.find(query), ({ items }) => idsOf(items));
        expect(yield* found({ overdueOn: day("1970-01-05") })).toEqual([]);
        expect(yield* found({ overdueOn: day("1970-01-06") })).toEqual([ana.id]);
        yield* checklists.cancel(ana.id);
        expect(yield* found({ overdueOn: day("1971-01-01") })).toEqual([lee.id]);
        expect(yield* found({ isOpen: false })).toEqual([ana.id]);
        expect(yield* found({ isOpen: true })).toEqual([lee.id]);
        yield* templates.update(templateId, { name: "Hi", tasks: [task("Wave", 1)] });
        expect((yield* checklists.get(lee.id)).tasks).toEqual(lee.tasks);
        const elsewhere = checklists
          .get(lee.id)
          .pipe(Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000b2")));
        expect(yield* refusalOf(elsewhere)).toBe("NotFound");
      }));
  });
