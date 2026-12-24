/**
 * The events a segment's commands record, each at version 1. None says who
 * is in a dynamic segment, which changes as the parties do.
 *
 * See {@link MembersChanged} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Party from "../party/Party.js";
import * as Schema from "effect/Schema";
import * as Segment from "./Segment.js";

/** The payload of an event that says only which segment. */
const Named = Schema.Struct({ segmentId: Segment.SegmentId });

/** A segment was created. */
export const Created = DomainEvent.make("crm.segment.created", Named);

/** A segment's name, description, criteria or required consent changed. */
export const Updated = DomainEvent.make("crm.segment.updated", Named);

/**
 * A static segment's members changed, or a merge of parties changed them.
 *
 * @example
 * ```ts
 * import * as SegmentEvent from "@thomasfosterau/effect-biz/crm/SegmentEvent";
 *
 * console.log(SegmentEvent.MembersChanged.type); // "crm.segment.members-changed"
 * ```
 */
export const MembersChanged = DomainEvent.make(
  "crm.segment.members-changed",
  Schema.Struct({
    segmentId: Segment.SegmentId,
    added: Schema.Array(Party.PartyId),
    removed: Schema.Array(Party.PartyId),
  }),
);

/** A segment was archived. */
export const Archived = DomainEvent.make("crm.segment.archived", Named);

/** An archived segment was restored. */
export const Restored = DomainEvent.make("crm.segment.restored", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  MembersChanged,
  Archived,
  Restored,
]);
