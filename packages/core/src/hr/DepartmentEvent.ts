/**
 * The events a department's commands record, each at version 1. A payload
 * carries ids and the department's code, never its name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as Department from "./Department.js";

/** What every event of a department carries. */
export const Payload = Schema.Struct({
  /** The department. */
  departmentId: Department.DepartmentId,
  /** What documents name it by. */
  code: Department.Code,
});

/** What every event of a department carries. */
export type Payload = typeof Payload.Type;

/** The payload of a department's events. */
export const payloadOf = ({ id, code }: Pick<Department.Department, "id" | "code">): Payload => ({
  departmentId: id,
  code,
});

/**
 * A department was created.
 *
 * @example
 * ```ts
 * import * as DepartmentEvent from "@thomasfosterau/effect-biz/hr/DepartmentEvent";
 *
 * console.log(DepartmentEvent.Created.type, DepartmentEvent.Created.version); // "hr.department.created" 1
 * ```
 */
export const Created = DomainEvent.make("hr.department.created", Payload);

/** A department was renamed or given another head or parent. */
export const Updated = DomainEvent.make("hr.department.updated", Payload);

/** A department was archived. */
export const Archived = DomainEvent.make("hr.department.archived", Payload);

/** A department was restored. */
export const Restored = DomainEvent.make("hr.department.restored", Payload);

/** Every event of a department, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
