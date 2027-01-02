/**
 * The events of a leave request, each at version 1. They carry ids alone:
 * when somebody is away, for what and why is nobody else's business. A
 * subscriber that needs to know reads the request.
 *
 * See {@link Approved} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as Employee from "./Employee.js";
import * as LeaveRequest from "./LeaveRequest.js";

/** What every event of a request carries. */
export const Payload = Schema.Struct({
  /** The request. */
  requestId: LeaveRequest.LeaveRequestId,
  /** The employee. */
  employeeId: Employee.EmployeeId,
});

/** What every event of a request carries. */
export type Payload = typeof Payload.Type;

/** The payload of a request's events. */
export const payloadOf = ({
  id,
  employeeId,
}: Pick<LeaveRequest.LeaveRequest, "id" | "employeeId">): Payload => ({
  requestId: id,
  employeeId,
});

/** A request was drafted. */
export const Created = DomainEvent.make("hr.leave-request.created", Payload);

/** A draft was changed, or a request was made a draft again. */
export const Updated = DomainEvent.make("hr.leave-request.updated", Payload);

/** A request waits for approval. */
export const Submitted = DomainEvent.make("hr.leave-request.submitted", Payload);

/**
 * A request was approved, and its days were taken from the balance.
 *
 * @example
 * ```ts
 * import * as LeaveRequestEvent from "@thomasfosterau/effect-biz/hr/LeaveRequestEvent";
 *
 * const { Approved } = LeaveRequestEvent;
 * console.log(Approved.type, Approved.version); // "hr.leave-request.approved" 1
 * ```
 */
export const Approved = DomainEvent.make("hr.leave-request.approved", Payload);

/** An approver rejected a request. */
export const Rejected = DomainEvent.make("hr.leave-request.rejected", Payload);

/** A request was given up. What had been taken from the balance was given back. */
export const Cancelled = DomainEvent.make("hr.leave-request.cancelled", Payload);

/** Payroll paid the leave, so the request can't be given up any more. */
export const Taken = DomainEvent.make("hr.leave-request.taken", Payload);

/** Every event of a request, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Submitted,
  Approved,
  Rejected,
  Cancelled,
  Taken,
]);
