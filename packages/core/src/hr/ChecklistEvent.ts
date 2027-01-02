/**
 * The events a checklist's commands record, each at version 1, for a host to
 * tell people what there is to do. A payload carries ids, and never a date,
 * what a task is or who did it: a subscriber that needs one reads the
 * checklist.
 *
 * See {@link TaskCompleted} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as Checklist from "./Checklist.js";
import * as ChecklistTemplate from "./ChecklistTemplate.js";
import * as Employee from "./Employee.js";

/** What every event of a checklist carries. */
export const Payload = Schema.Struct({
  /** The checklist. */
  checklistId: Checklist.ChecklistId,
  /** The employee it is for. */
  employeeId: Employee.EmployeeId,
  /** The template it was started from. */
  templateId: ChecklistTemplate.ChecklistTemplateId,
  /** Whether it is for their start or their leaving. */
  kind: ChecklistTemplate.Kind,
});

/** What every event of a checklist carries. */
export type Payload = typeof Payload.Type;

/** The payload of a checklist's events. */
export const payloadOf = ({
  id,
  employeeId,
  templateId,
  kind,
}: Pick<Checklist.Checklist, "id" | "employeeId" | "templateId" | "kind">): Payload => ({
  checklistId: id,
  employeeId,
  templateId,
  kind,
});

const OfTask = Schema.Struct({ ...Payload.fields, taskId: Checklist.ChecklistTaskId });

/** A checklist was started: its tasks are to be done. */
export const Started = DomainEvent.make("hr.checklist.started", Payload);

/**
 * A task was done.
 *
 * @example
 * ```ts
 * import * as ChecklistEvent from "@thomasfosterau/effect-biz/hr/ChecklistEvent";
 *
 * const { TaskCompleted } = ChecklistEvent;
 * console.log(TaskCompleted.type, TaskCompleted.version); // "hr.checklist.task-completed" 1
 * ```
 */
export const TaskCompleted = DomainEvent.make("hr.checklist.task-completed", OfTask);

/** Somebody said that a task need not be done. */
export const TaskWaived = DomainEvent.make("hr.checklist.task-waived", OfTask);

/** A task is to be done after all, or again. */
export const TaskReopened = DomainEvent.make("hr.checklist.task-reopened", OfTask);

/** Nothing in a checklist is left to do. It comes after the event of the last task. */
export const Completed = DomainEvent.make("hr.checklist.completed", Payload);

/** The employee's first or last day moved, and with it the day that every task is due. */
export const Rescheduled = DomainEvent.make("hr.checklist.rescheduled", Payload);

/** Nobody is to do what was left in a checklist. */
export const Cancelled = DomainEvent.make("hr.checklist.cancelled", Payload);

/** Every event of a checklist, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Started,
  TaskCompleted,
  TaskWaived,
  TaskReopened,
  Completed,
  Rescheduled,
  Cancelled,
]);
