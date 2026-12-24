/**
 * The events recorded of attributes, each at version 1. A payload carries ids,
 * never a name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as Attribute from "./Attribute.js";

/** The payload of every event: which it is. */
const Named = Schema.Struct({
  attributeId: Attribute.AttributeId,
});

/**
 * An attribute was created.
 *
 * @example
 * ```ts
 * import * as AttributeEvent from "@thomasfosterau/effect-biz/catalogue/AttributeEvent";
 *
 * console.log(AttributeEvent.Created.type); // "catalogue.attribute.created"
 * ```
 */
export const Created = DomainEvent.make("catalogue.attribute.created", Named);

/** An attribute changed. */
export const Updated = DomainEvent.make("catalogue.attribute.updated", Named);

/** An attribute was archived. */
export const Archived = DomainEvent.make("catalogue.attribute.archived", Named);

/** An attribute was restored. */
export const Restored = DomainEvent.make("catalogue.attribute.restored", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
