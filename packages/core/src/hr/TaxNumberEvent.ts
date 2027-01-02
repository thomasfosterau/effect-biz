/**
 * The events that an employee's tax number records. They say that there is
 * one, or that there is none now, and nothing of the number.
 *
 * See {@link Set} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Employee from "./Employee.js";

/** What each event carries. */
export const Payload = Schema.Struct({
  /** The employee. */
  employeeId: Employee.EmployeeId,
});

/** What each event carries. */
export type Payload = typeof Payload.Type;

/**
 * An employee's tax number was given, or another in its place.
 *
 * @example
 * ```ts
 * import * as TaxNumberEvent from "@thomasfosterau/effect-biz/hr/TaxNumberEvent";
 *
 * console.log(TaxNumberEvent.Set.type); // "hr.tax-number.set"
 * ```
 */
export const Set = DomainEvent.make("hr.tax-number.set", Payload);

/** An employee's tax number was removed. */
export const Removed = DomainEvent.make("hr.tax-number.removed", Payload);

/** Both events, for `AuditTrail.subscriber`: they are in the employee's trail too. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = Array.map([Set, Removed], (event) =>
  AuditTrail.tracked(event, {
    touches: ({ employeeId }) => [{ entityKind: Employee.ENTITY, entityId: employeeId }],
  }),
);
