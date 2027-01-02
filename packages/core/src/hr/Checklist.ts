/**
 * The checklist model: what is to be done for one employee who starts or
 * leaves, and what of it is done.
 *
 * Its tasks are copied from a `ChecklistTemplate`, and are due so many days
 * before or after the employee's first or last day. That day is their own:
 * as it moves, so does what is due.
 *
 * See {@link dueOn} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Id from "../Id.js";
import * as PersonalData from "../PersonalData.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import * as ChecklistTemplate from "./ChecklistTemplate.js";
import * as Employee from "./Employee.js";

/** The kind of entity a checklist is: what errors, events and policies name. */
export const ENTITY = "Checklist";

/** The id of a checklist. */
export const ChecklistId = Id.make("ChecklistId");

/** The id of a checklist. */
export type ChecklistId = typeof ChecklistId.Type;

/** The id of a task of a checklist. */
export const ChecklistTaskId = Id.make("ChecklistTaskId");

/** The id of a task of a checklist. */
export type ChecklistTaskId = typeof ChecklistTaskId.Type;

/** What came of a task: it was done, or somebody said that it need not be. */
export const Outcome = Schema.Struct({
  /** Whether it was done. */
  kind: Schema.Literals(["done", "not-needed"]),
  /** When that was said. */
  at: Schema.DateTimeUtcFromString,
  /** The id of the actor that said so. */
  by: Schema.NonEmptyString,
});

/** What came of a task. */
export type Outcome = typeof Outcome.Type;

/** Something to be done for an employee. */
export const Task = Schema.Struct({
  /** Its id. */
  id: ChecklistTaskId,
  ...ChecklistTemplate.Task.fields,
  /** What came of it. It is open until then. */
  outcome: Schema.OptionFromNullOr(Outcome),
});

/** Something to be done for an employee. */
export type Task = typeof Task.Type;

/** Where a checklist stands: something is still to be done, nothing is, or nobody is to do it any more. */
export const Status = Schema.Literals(["open", "done", "cancelled"]);

/** Where a checklist stands. */
export type Status = typeof Status.Type;

const Day = CalendarDate.CalendarDate.pipe(PersonalData.annotate("employment"));

/** What is to be done for an employee who starts or leaves. */
export class Checklist extends Schema.Class<Checklist, { readonly brand: unique symbol }>(
  "@effect-biz/hr/Checklist/Checklist",
)({
  /** Its id. */
  id: ChecklistId,
  /** The company that employs them. */
  companyId: Tenancy.CompanyId,
  /** The employee. */
  employeeId: Employee.EmployeeId,
  /** The template it was started from. */
  templateId: ChecklistTemplate.ChecklistTemplateId,
  /** Whether it is for their start or their leaving. */
  kind: ChecklistTemplate.Kind,
  /** What people call it: the template's name when it started. */
  name: ChecklistTemplate.ChecklistTemplate.fields.name,
  /** The employee's first or last day, which the tasks are due by. */
  basisOn: Day,
  /** What is to be done, as the template had it when it started. */
  tasks: Schema.NonEmptyArray(Task),
  /** Whether nobody is to do it any more. */
  isCancelled: Schema.Boolean,
  /** When the first of the open tasks is due. `None` when it is done or cancelled. */
  nextDueOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate).pipe(
    PersonalData.annotate("employment"),
  ),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** Where a checklist stands. */
export const statusOf = ({
  isCancelled,
  nextDueOn,
}: Pick<Checklist, "isCancelled" | "nextDueOn">): Status => {
  if (isCancelled) return "cancelled";
  return Option.isSome(nextDueOn) ? "open" : "done";
};

/**
 * When a task of a checklist is due.
 *
 * @example
 * ```ts
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Checklist from "@thomasfosterau/effect-biz/hr/Checklist";
 *
 * const basisOn = CalendarDate.CalendarDate.make("2026-02-02");
 *
 * console.log(Checklist.dueOn({ basisOn }, { dueAfter: -7 })); // "2026-01-26"
 * ```
 */
export const dueOn = (
  { basisOn }: Pick<Checklist, "basisOn">,
  { dueAfter }: Pick<Task, "dueAfter">,
): CalendarDate.CalendarDate => CalendarDate.addDays(basisOn, dueAfter);

/** The tasks that nothing came of yet, none when the checklist is cancelled. */
export const openTasks = <T extends Pick<Task, "outcome">>({
  isCancelled,
  tasks,
}: {
  readonly isCancelled: boolean;
  readonly tasks: ReadonlyArray<T>;
}): ReadonlyArray<T> =>
  isCancelled ? [] : Array.filter(tasks, ({ outcome }) => Option.isNone(outcome));

/** The open tasks of a checklist that were due before a day. */
export const overdueTasks = (
  checklist: Pick<Checklist, "basisOn" | "isCancelled" | "tasks">,
  day: CalendarDate.CalendarDate,
): ReadonlyArray<Task> =>
  Array.filter(openTasks(checklist), (task) => dueOn(checklist, task) < day);

/** When the first open task is due: what `nextDueOn` must be. */
export const nextDue = (
  checklist: Pick<Checklist, "basisOn" | "isCancelled" | "tasks">,
): Option.Option<CalendarDate.CalendarDate> =>
  Array.head(
    Array.sort(
      Array.map(openTasks(checklist), (task) => dueOn(checklist, task)),
      O.String,
    ),
  );

/** Which checklists to find: those that meet every condition given. */
export interface ChecklistQuery extends Query.Query<Checklist> {
  /** They are for any of these employees. */
  readonly employeeIds?: ReadonlyArray<Employee.EmployeeId>;
  /** Whether anything in them is still to be done. */
  readonly isOpen?: boolean;
  /** An open task of theirs was due before this day. {@link overdueTasks} says which. */
  readonly overdueOn?: CalendarDate.CalendarDate;
}

/** What starting a checklist by hand takes. */
export const StartInput = Schema.Struct({
  /** Who it is for. */
  employeeId: Employee.EmployeeId,
  /** The template to start it from. */
  templateId: ChecklistTemplate.ChecklistTemplateId,
});

/** What starting a checklist by hand takes. */
export type StartInput = typeof StartInput.Type;

/** What completing a task takes. */
export const CompleteInput = Schema.Struct({
  /** The documents that are in, by the names that the task gives them. */
  documents: Schema.optionalKey(Schema.Array(Schema.String)),
});

/** What completing a task takes. */
export type CompleteInput = typeof CompleteInput.Type;
