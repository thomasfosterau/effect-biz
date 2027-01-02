/**
 * The events a leave type's commands record, each at version 1. A payload
 * carries ids and the leave type's code, never its name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as LeaveType from "./LeaveType.js";

/** What every event of a leave type carries. */
export const Payload = Schema.Struct({
  /** The leave type. */
  leaveTypeId: LeaveType.LeaveTypeId,
  /** What payroll names it by. */
  code: LeaveType.Code,
});

/** What every event of a leave type carries. */
export type Payload = typeof Payload.Type;

/** The payload of a leave type's events. */
export const payloadOf = ({ id, code }: Pick<LeaveType.LeaveType, "id" | "code">): Payload => ({
  leaveTypeId: id,
  code,
});

/**
 * A leave type was created.
 *
 * @example
 * ```ts
 * import * as LeaveTypeEvent from "@thomasfosterau/effect-biz/hr/LeaveTypeEvent";
 *
 * console.log(LeaveTypeEvent.Created.type, LeaveTypeEvent.Created.version); // "hr.leave-type.created" 1
 * ```
 */
export const Created = DomainEvent.make("hr.leave-type.created", Payload);

/** A leave type was changed. */
export const Updated = DomainEvent.make("hr.leave-type.updated", Payload);

/** A leave type was archived. */
export const Archived = DomainEvent.make("hr.leave-type.archived", Payload);

/** A leave type was restored. */
export const Restored = DomainEvent.make("hr.leave-type.restored", Payload);

/** Every event of a leave type, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
