/**
 * The events a position's commands record, each at version 1. A payload
 * carries ids, never the title.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as Position from "./Position.js";

/** What every event of a position carries. */
export const Payload = Schema.Struct({
  /** The position. */
  positionId: Position.PositionId,
});

/** What every event of a position carries. */
export type Payload = typeof Payload.Type;

/** The payload of a position's events. */
export const payloadOf = ({ id }: Pick<Position.Position, "id">): Payload => ({ positionId: id });

/**
 * A position was created.
 *
 * @example
 * ```ts
 * import * as PositionEvent from "@thomasfosterau/effect-biz/hr/PositionEvent";
 *
 * console.log(PositionEvent.Created.type, PositionEvent.Created.version); // "hr.position.created" 1
 * ```
 */
export const Created = DomainEvent.make("hr.position.created", Payload);

/** A position was changed. */
export const Updated = DomainEvent.make("hr.position.updated", Payload);

/** A position was archived. */
export const Archived = DomainEvent.make("hr.position.archived", Payload);

/** A position was restored. */
export const Restored = DomainEvent.make("hr.position.restored", Payload);

/** Every event of a position, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
