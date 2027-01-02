/**
 * The event of the leave ledger, at version 1. It carries ids alone: what
 * leave somebody takes, and when, is nobody else's business. A subscriber
 * that needs to know reads the entry.
 *
 * See {@link Recorded} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as Employee from "./Employee.js";
import * as LeaveEntry from "./LeaveEntry.js";

/** What the event carries. */
export const Payload = Schema.Struct({
  /** The entry. */
  entryId: LeaveEntry.LeaveEntryId,
  /** The employee. */
  employeeId: Employee.EmployeeId,
});

/** What the event carries. */
export type Payload = typeof Payload.Type;

/**
 * How much leave an employee has changed.
 *
 * @example
 * ```ts
 * import * as LeaveEntryEvent from "@thomasfosterau/effect-biz/hr/LeaveEntryEvent";
 *
 * const { Recorded } = LeaveEntryEvent;
 * console.log(Recorded.type, Recorded.version); // "hr.leave-entry.recorded" 1
 * ```
 */
export const Recorded = DomainEvent.make("hr.leave-entry.recorded", Payload);

/** Every event of the leave ledger, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([Recorded]);
