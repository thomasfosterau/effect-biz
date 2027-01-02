/**
 * The event that setting an employee's pay setup records. It names the fields
 * that changed, and never what they hold.
 *
 * See {@link Updated} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Employee from "../hr/Employee.js";

/** The fields that {@link Updated} may name. */
export const ChangedField = Schema.Literals(["recurring", "split", "fundMember", "declaration"]);

/** A field that {@link Updated} may name. */
export type ChangedField = typeof ChangedField.Type;

/**
 * An employee's pay setup was given or changed; `changed` names what of it.
 *
 * @example
 * ```ts
 * import * as PaySetupEvent from "@thomasfosterau/effect-biz/payroll/PaySetupEvent";
 *
 * console.log(PaySetupEvent.Updated.type); // "payroll.pay-setup.updated"
 * ```
 */
export const Updated = DomainEvent.make(
  "payroll.pay-setup.updated",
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
