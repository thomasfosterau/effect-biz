/**
 * The events an employee's commands record, each at version 1. A payload
 * carries ids and the names of fields, never a date, a name or other personal
 * data: a subscriber that needs one reads the employee.
 *
 * See {@link Hired} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Party from "../party/Party.js";
import * as Schema from "effect/Schema";
import * as Employee from "./Employee.js";

/** What every event of an employee carries. */
export const Payload = Schema.Struct({
  /** The employee. */
  employeeId: Employee.EmployeeId,
  /** The person. */
  partyId: Party.PartyId,
});

/** What every event of an employee carries. */
export type Payload = typeof Payload.Type;

/** The payload of an employee's events. */
export const payloadOf = ({ id, partyId }: Pick<Employee.Employee, "id" | "partyId">): Payload => ({
  employeeId: id,
  partyId,
});

/** What `hr.employee.updated` may name: the fields of an employee, and why the employment ended. */
export const ChangedField = Schema.Literals([
  "startsOn",
  "endsOn",
  "isOnLeave",
  "workLocation",
  "departmentId",
  "positionId",
  "managerId",
  "departure",
]);

/** A field that `hr.employee.updated` may name. */
export type ChangedField = typeof ChangedField.Type;

/**
 * Somebody was hired, from a day that may be to come.
 *
 * @example
 * ```ts
 * import * as EmployeeEvent from "@thomasfosterau/effect-biz/hr/EmployeeEvent";
 *
 * console.log(EmployeeEvent.Hired.type, EmployeeEvent.Hired.version); // "hr.employee.hired" 1
 * ```
 */
export const Hired = DomainEvent.make("hr.employee.hired", Payload);

/** An employee's fields changed, or where they are in the business; `changed` names them. */
export const Updated = DomainEvent.make(
  "hr.employee.updated",
  Schema.Struct({ ...Payload.fields, changed: Schema.Array(ChangedField) }),
);

/** An employment was given a last day, which may be to come. Another day or reason for it is `Updated`. */
export const Terminated = DomainEvent.make("hr.employee.terminated", Payload);

/** An employment that was to end, or had ended, goes on after all. */
export const Reinstated = DomainEvent.make("hr.employee.reinstated", Payload);

/** An employee was archived. */
export const Archived = DomainEvent.make("hr.employee.archived", Payload);

/** An employee was restored. */
export const Restored = DomainEvent.make("hr.employee.restored", Payload);

/** Every event of an employee, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Hired,
  Updated,
  Terminated,
  Reinstated,
  Archived,
  Restored,
]);
