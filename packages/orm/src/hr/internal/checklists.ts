/** What `ChecklistTemplates` and `Checklists` do, over the stores, and what starts checklists by itself. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Checklist from "@thomasfosterau/effect-biz/hr/Checklist";
import * as ChecklistEvent from "@thomasfosterau/effect-biz/hr/ChecklistEvent";
import type * as Checklists from "@thomasfosterau/effect-biz/hr/Checklists";
import * as ChecklistTemplate from "@thomasfosterau/effect-biz/hr/ChecklistTemplate";
import * as ChecklistTemplateEvent from "@thomasfosterau/effect-biz/hr/ChecklistTemplateEvent";
import type * as ChecklistTemplates from "@thomasfosterau/effect-biz/hr/ChecklistTemplates";
import type * as Department from "@thomasfosterau/effect-biz/hr/Department";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as Id from "@thomasfosterau/effect-biz/Id";
import {
  documents,
  everyPage,
  expecting,
  fieldsOf,
  happened,
  lifecycle,
  patched,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { changing, forCompanyOf, violation } from "./changing.js";

const given = Option.fromUndefinedOr;

type List = Checklist.Checklist;
type Template = ChecklistTemplate.ChecklistTemplate;

/** What `ChecklistTemplates` calls. */
export const checklistTemplates = Effect.map(
  changing,
  (stores): ChecklistTemplates.Implementation => {
    const { transact, insert, change, generate, archive, restore, get, find } = lifecycle(
      stores.tools,
      {
        entity: ChecklistTemplate.ENTITY,
        repository: stores.checklistTemplates,
        events: ChecklistTemplateEvent,
        payload: ChecklistTemplateEvent.payloadOf,
      },
    );
    const department = stores.activeDepartment("departmentId");
    const position = stores.activePosition("positionId");

    return {
      get,
      find,
      archive,
      restore,
      create: Effect.fnUntraced(function* (input) {
        const companyId = yield* Tenancy.currentCompany;
        const id = yield* generate(ChecklistTemplate.ChecklistTemplateId);
        const departmentId = given(input.departmentId);
        const positionId = given(input.positionId);

        return yield* transact(
          Effect.gen(function* () {
            yield* department(companyId, departmentId);
            yield* position(companyId, positionId);
            const audit = yield* Audit.created;
            return yield* insert(
              new ChecklistTemplate.ChecklistTemplate({
                ...input,
                id,
                companyId,
                departmentId,
                positionId,
                audit,
              }),
            );
          }),
        );
      }),
      update: (id, input, version) =>
        transact(
          forCompanyOf(stores.checklistTemplates.get(id), ({ companyId }) =>
            change(id, given(version), (current) =>
              Effect.gen(function* () {
                yield* department(companyId, input.departmentId ?? Option.none());
                yield* position(companyId, input.positionId ?? Option.none());

                return new ChecklistTemplate.ChecklistTemplate(patched(current, input));
              }),
            ),
          ),
        ),
    };
  },
);

/** A checklist with some fields changed, and with them when it is next due. */
const withFields = (
  current: List,
  changes: Partial<Pick<List, "basisOn" | "tasks" | "isCancelled">>,
): List => {
  const next = patched(fieldsOf(current), changes);
  return new Checklist.Checklist({ ...next, nextDueOn: Checklist.nextDue(next) });
};

const isOpen = (checklist: List) => Checklist.statusOf(checklist) === "open";

/** The day that the tasks of a kind are due by: the first, or the last one, if they are to leave. */
const basisOf = (
  { startsOn, endsOn }: Employee.Employee,
  kind: ChecklistTemplate.Kind,
): Option.Option<CalendarDate.CalendarDate> =>
  kind === "onboarding" ? Option.some(startsOn) : endsOn;

/** An outcome from now on, or the one that the task has where it is the same. */
const outcomeOf = (kind: Checklist.Outcome["kind"], { outcome }: Checklist.Task) =>
  Option.exists(outcome, (known) => known.kind === kind)
    ? Effect.succeed(outcome)
    : Effect.map(Audit.stamp, (stamp) => Option.some({ kind, ...stamp }));

/** What `Checklists` calls, and what keeps checklists in step with employees. */
export const checklists = Effect.map(changing, (stores) => {
  const { checklists: repository, checklistTemplates: templates, employees, command } = stores;
  const generate = <I extends string>(schema: Id.IdSchema<Id.BrandKey<I>>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, stores.tools.ids);
  const store = documents(Checklist.ENTITY, repository, stores.tools.recorder);

  const listsOf = (employeeId: Employee.EmployeeId) =>
    everyPage((page) => repository.find({ employeeIds: [employeeId] }, page));

  const startFrom = (
    template: Template,
    { id: employeeId, companyId }: Employee.Employee,
    basisOn: CalendarDate.CalendarDate,
  ) =>
    Effect.gen(function* () {
      const tasks = yield* Effect.forEach(
        template.tasks,
        (task) =>
          Effect.map(generate(Checklist.ChecklistTaskId), (id) => ({
            ...task,
            id,
            outcome: Option.none(),
          })),
        { concurrency: 1 },
      );
      const fields = { basisOn, tasks, isCancelled: false };
      const next = new Checklist.Checklist({
        ...fields,
        id: yield* generate(Checklist.ChecklistId),
        companyId,
        employeeId,
        templateId: template.id,
        kind: template.kind,
        name: template.name,
        nextDueOn: Checklist.nextDue(fields),
        audit: yield* Audit.created,
      });
      return yield* store.insert({
        next,
        events: [happened(ChecklistEvent.Started, ChecklistEvent.payloadOf(next))],
      });
    });

  const cancel = (current: List) =>
    store.save(current, {
      next: withFields(current, { isCancelled: true }),
      events: [happened(ChecklistEvent.Cancelled, ChecklistEvent.payloadOf(current))],
    });

  /** Runs a command on a stored checklist that some statuses allow. */
  const on = <A, E, R>(
    name: string,
    allowed: ReadonlyArray<Checklist.Status>,
    { id, version }: { readonly id: List["id"]; readonly version: Option.Option<number> },
    decide: (current: List) => Effect.Effect<A, E, R>,
  ) =>
    UnitOfWork.within(
      stores.tools.unitOfWork,
      forCompanyOf(store.load(id, Option.getOrUndefined(version)), (current) =>
        Effect.andThen(
          expecting(Checklist.ENTITY, { id, status: Checklist.statusOf(current) }, allowed, name),
          decide(current),
        ),
      ),
    );

  /** Says what came of a task, or that it is open. */
  const settle = <E, R>(
    name: string,
    target: {
      readonly id: List["id"];
      readonly taskId: Checklist.ChecklistTaskId;
      readonly version: Option.Option<number>;
    },
    event:
      | typeof ChecklistEvent.TaskCompleted
      | typeof ChecklistEvent.TaskWaived
      | typeof ChecklistEvent.TaskReopened,
    decide: (task: Checklist.Task) => Effect.Effect<Checklist.Task["outcome"], E, R>,
  ) =>
    on(name, ["open", "done"], target, (current) =>
      Effect.gen(function* () {
        const { taskId } = target;
        const task = yield* Effect.fromOption(
          Array.findFirst(current.tasks, (each) => each.id === taskId),
          () => new BizError.NotFound({ entity: "ChecklistTask", id: taskId }),
        );
        const outcome = yield* decide(task);
        const next = withFields(current, {
          tasks: Array.map(current.tasks, (each) =>
            each.id === taskId ? { ...each, outcome } : each,
          ),
        });
        const payload = ChecklistEvent.payloadOf(current);
        return yield* store.save(current, {
          next,
          events: [
            happened(event, { ...payload, taskId }),
            ...(isOpen(current) && !isOpen(next)
              ? [happened(ChecklistEvent.Completed, payload)]
              : []),
          ],
        });
      }),
    );

  const service: Checklists.Implementation = {
    get: (id) => repository.get(id),
    find: (query, request) => repository.find(query, request),
    start: ({ employeeId, templateId }) =>
      command(
        forCompanyOf(employees.get(employeeId), (employee) =>
          Effect.gen(function* () {
            yield* refuseIf(Audit.isArchived(employee), () =>
              BizError.invalid(["employeeId"], "Not an active employee"),
            );
            const template = yield* templates.get(templateId);
            yield* refuseIf(
              Audit.isArchived(template) || template.companyId !== employee.companyId,
              () => BizError.invalid(["templateId"], "Not an active template of their company"),
            );
            const basisOn = yield* Effect.fromOption(basisOf(employee, template.kind), () =>
              violation("not-terminated", "The employment was given no last day"),
            );
            yield* refuseIf(
              Array.some(
                yield* listsOf(employeeId),
                (each) => each.templateId === templateId && isOpen(each),
              ),
              () => violation("checklist-open", "They have that checklist already"),
            );
            return yield* startFrom(template, employee, basisOn);
          }),
        ),
      ),
    complete: (id, taskId, { documents: named = [] } = {}, version) =>
      settle(
        "complete",
        { id, taskId, version: given(version) },
        ChecklistEvent.TaskCompleted,
        (task) =>
          Effect.andThen(
            refuseIf(!Array.every(task.documents, (each) => named.includes(each)), () =>
              violation("documents-missing", "Not every document that it asks for is in"),
            ),
            outcomeOf("done", task),
          ),
      ),
    waive: (id, taskId, version) =>
      settle("waive", { id, taskId, version: given(version) }, ChecklistEvent.TaskWaived, (task) =>
        outcomeOf("not-needed", task),
      ),
    reopen: (id, taskId, version) =>
      settle(
        "reopen",
        { id, taskId, version: given(version) },
        ChecklistEvent.TaskReopened,
        () => Effect.succeedNone,
      ),
    cancel: (id, version) => on("cancel", ["open"], { id, version: given(version) }, cancel),
  };

  /** A department, and each that it is part of. */
  const departmentsOf = (
    id: Employee.Employee["departmentId"],
  ): Effect.Effect<
    ReadonlyArray<Department.DepartmentId>,
    Effect.Error<ReturnType<typeof stores.departments.getMany>>,
    Effect.Services<ReturnType<typeof stores.departments.getMany>>
  > =>
    Option.match(id, {
      onNone: () => Effect.succeed([]),
      onSome: (self) =>
        Effect.flatMap(stores.departments.getMany([self]), (found) =>
          Effect.map(
            departmentsOf(Option.flatMap(Array.head(found), ({ parentId }) => parentId)),
            Array.prepend(self),
          ),
        ),
    });

  /** Starts a checklist from every template of a kind that is for where the employee is now. */
  const startAll = (
    employee: Employee.Employee,
    kind: ChecklistTemplate.Kind,
    isNeeded: (templateId: Template["id"]) => boolean,
  ) =>
    Effect.gen(function* () {
      const basisOn = basisOf(employee, kind);
      if (Option.isNone(basisOn)) return;
      const place = {
        departmentIds: yield* departmentsOf(employee.departmentId),
        positionId: employee.positionId,
      };
      const all = yield* everyPage((page) =>
        templates.find({ eq: { companyId: employee.companyId, kind } }, page),
      );
      yield* Effect.forEach(
        Array.filter(
          all,
          (template) => ChecklistTemplate.isFor(template, place) && isNeeded(template.id),
        ),
        (template) => startFrom(template, employee, basisOn.value),
        { concurrency: 1, discard: true },
      );
    });

  return {
    service,
    /**
     * Brings an employee's checklists to what the employee is now, whichever
     * event said that they changed: those of an archived employee, or of a
     * leaving that is off, are cancelled, and the others move with their day.
     * `starting` is the kind that the event starts, if any.
     */
    follow: (
      employeeId: Employee.EmployeeId,
      starting: Option.Option<ChecklistTemplate.Kind>,
    ): Effect.Effect<void, BizError.BizError, Subscriber.PerEvent> =>
      command(
        forCompanyOf(employees.get(employeeId), (employee) =>
          Effect.gen(function* () {
            const isGone = Audit.isArchived(employee);
            const known = yield* listsOf(employeeId);
            yield* Effect.forEach(
              Array.filter(known, isOpen),
              (each) =>
                Option.match(
                  Option.filter(basisOf(employee, each.kind), () => !isGone),
                  {
                    onNone: () => cancel(each),
                    onSome: (basisOn) =>
                      store.save(each, {
                        next: withFields(each, { basisOn }),
                        events: [
                          happened(ChecklistEvent.Rescheduled, ChecklistEvent.payloadOf(each)),
                        ],
                      }),
                  },
                ),
              { concurrency: 1, discard: true },
            );
            if (isGone || Option.isNone(starting)) return;
            yield* startAll(
              employee,
              starting.value,
              (templateId) =>
                !Array.some(known, (each) => each.templateId === templateId && isOpen(each)),
            );
          }),
        ),
      ),
  };
});
