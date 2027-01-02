/**
 * The events recorded of work centres, each at version 1. A payload carries
 * ids and the code, never what an hour costs.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as WorkCentre from "./WorkCentre.js";

const { fields } = WorkCentre.WorkCentre;

/** What every event says: which work centre. */
export const Payload = Schema.Struct({
  /** The work centre. */
  workCentreId: WorkCentre.WorkCentreId,
  /** The company whose it is. */
  companyId: fields.companyId,
  /** What documents name it by. */
  code: fields.code,
});

/** What every event says. */
export type Payload = typeof Payload.Type;

/** What every event says of a work centre. */
export const payloadOf = ({ id, companyId, code }: WorkCentre.WorkCentre): Payload => ({
  workCentreId: id,
  companyId,
  code,
});

/**
 * A work centre was created.
 *
 * @example
 * ```ts
 * import * as WorkCentreEvent from "@thomasfosterau/effect-biz/manufacturing/WorkCentreEvent";
 *
 * console.log(WorkCentreEvent.Created.type); // "manufacturing.work-centre.created"
 * ```
 */
export const Created = DomainEvent.make("manufacturing.work-centre.created", Payload);

/** A work centre was changed. */
export const Updated = DomainEvent.make("manufacturing.work-centre.updated", Payload);

/** A work centre was archived. */
export const Archived = DomainEvent.make("manufacturing.work-centre.archived", Payload);

/** A work centre was restored. */
export const Restored = DomainEvent.make("manufacturing.work-centre.restored", Payload);

/** Every event of work centres, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
