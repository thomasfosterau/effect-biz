/**
 * The events recorded of routings, each at version 1. A payload
 * carries ids, the revision and its days, never what somebody wrote.
 *
 * See {@link Activated} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Routing from "./Routing.js";

const { fields } = Routing.Routing;

/** What every event says: which routing, and when it is in effect. */
export const Payload = Schema.Struct({
  /** The routing. */
  routingId: Routing.RoutingId,
  /** The company that makes it. */
  companyId: fields.companyId,
  /** What is made. */
  variantId: fields.variantId,
  /** Which of the variant's routings it is. */
  revision: fields.revision,
  /** The first day it is in effect, once it is active. */
  validFrom: fields.validFrom,
  /** The last day it is in effect, if it has one. */
  validUntil: fields.validUntil,
});

/** What every event says. */
export type Payload = typeof Payload.Type;

/** What every event says of a routing. */
export const payloadOf = ({
  id,
  companyId,
  variantId,
  revision,
  validFrom,
  validUntil,
}: Routing.Routing): Payload => ({
  routingId: id,
  companyId,
  variantId,
  revision,
  validFrom,
  validUntil,
});

/** A routing was drafted, new or from an earlier revision. */
export const Created = DomainEvent.make("manufacturing.routing.created", Payload);

/** A draft was changed. */
export const Updated = DomainEvent.make("manufacturing.routing.updated", Payload);

/**
 * A routing was put into effect, or the days that it is were
 * changed.
 *
 * @example
 * ```ts
 * import * as RoutingEvent from "@thomasfosterau/effect-biz/manufacturing/RoutingEvent";
 *
 * console.log(RoutingEvent.Activated.type); // "manufacturing.routing.activated"
 * ```
 */
export const Activated = DomainEvent.make("manufacturing.routing.activated", Payload);

/** A routing is no longer in effect on any day. */
export const Retired = DomainEvent.make("manufacturing.routing.retired", Payload);

/** A routing was archived. */
export const Archived = DomainEvent.make("manufacturing.routing.archived", Payload);

/** A routing was restored. */
export const Restored = DomainEvent.make("manufacturing.routing.restored", Payload);

/** Every event of routings, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Activated,
  Retired,
  Archived,
  Restored,
]);
