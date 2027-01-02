/**
 * The event that setting an employee's personal details records. It names the
 * fields that changed, and never what they hold.
 *
 * See {@link Updated} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as Employee from "./Employee.js";

/** The fields that {@link Updated} may name. */
export const ChangedField = Schema.Literals(["dateOfBirth", "emergencyContacts"]);

/** A field that {@link Updated} may name. */
export type ChangedField = typeof ChangedField.Type;

/**
 * An employee's personal details were given or changed; `changed` names them.
 *
 * @example
 * ```ts
 * import * as PersonalRecordEvent from "@thomasfosterau/effect-biz/hr/PersonalRecordEvent";
 *
 * console.log(PersonalRecordEvent.Updated.type); // "hr.personal-record.updated"
 * ```
 */
export const Updated = DomainEvent.make(
  "hr.personal-record.updated",
  Schema.Struct({
    /** The employee. */
    employeeId: Employee.EmployeeId,
    /** The fields. */
    changed: Schema.Array(ChangedField),
  }),
);

/** The event, for `AuditTrail.subscriber`: it is in the employee's trail too. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = [
  AuditTrail.tracked(Updated, {
    touches: ({ employeeId }) => [{ entityKind: Employee.ENTITY, entityId: employeeId }],
  }),
];
