/**
 * The events recorded of units, each at version 1. A payload carries ids,
 * never a name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as Unit from "./Unit.js";

/** The payload of every event: which it is. */
const Named = Schema.Struct({
  unitId: Unit.UnitId,
});

/**
 * A unit was created.
 *
 * @example
 * ```ts
 * import * as UnitEvent from "@thomasfosterau/effect-biz/catalogue/UnitEvent";
 *
 * console.log(UnitEvent.Created.type); // "catalogue.unit.created"
 * ```
 */
export const Created = DomainEvent.make("catalogue.unit.created", Named);

/** A unit changed. */
export const Updated = DomainEvent.make("catalogue.unit.updated", Named);

/** A unit was archived. */
export const Archived = DomainEvent.make("catalogue.unit.archived", Named);

/** A unit was restored. */
export const Restored = DomainEvent.make("catalogue.unit.restored", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
