/**
 * The events recorded of bills of materials, each at version 1. A payload
 * carries ids, the revision and its days, never what somebody wrote.
 *
 * See {@link Activated} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as BillOfMaterials from "./BillOfMaterials.js";

const { fields } = BillOfMaterials.BillOfMaterials;

/** What every event says: which bill of materials, and when it is in effect. */
export const Payload = Schema.Struct({
  /** The bill of materials. */
  billOfMaterialsId: BillOfMaterials.BillOfMaterialsId,
  /** The company that makes it. */
  companyId: fields.companyId,
  /** What is made. */
  variantId: fields.variantId,
  /** Which of the variant's bills it is. */
  revision: fields.revision,
  /** The first day it is in effect, once it is active. */
  validFrom: fields.validFrom,
  /** The last day it is in effect, if it has one. */
  validUntil: fields.validUntil,
});

/** What every event says. */
export type Payload = typeof Payload.Type;

/** What every event says of a bill of materials. */
export const payloadOf = ({
  id,
  companyId,
  variantId,
  revision,
  validFrom,
  validUntil,
}: BillOfMaterials.BillOfMaterials): Payload => ({
  billOfMaterialsId: id,
  companyId,
  variantId,
  revision,
  validFrom,
  validUntil,
});

/** A bill of materials was drafted, new or from an earlier revision. */
export const Created = DomainEvent.make("manufacturing.bill-of-materials.created", Payload);

/** A draft was changed. */
export const Updated = DomainEvent.make("manufacturing.bill-of-materials.updated", Payload);

/**
 * A bill of materials was put into effect, or the days that it is were
 * changed.
 *
 * @example
 * ```ts
 * import * as BillOfMaterialsEvent from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterialsEvent";
 *
 * console.log(BillOfMaterialsEvent.Activated.type); // "manufacturing.bill-of-materials.activated"
 * ```
 */
export const Activated = DomainEvent.make("manufacturing.bill-of-materials.activated", Payload);

/** A bill of materials is no longer in effect on any day. */
export const Retired = DomainEvent.make("manufacturing.bill-of-materials.retired", Payload);

/** A bill of materials was archived. */
export const Archived = DomainEvent.make("manufacturing.bill-of-materials.archived", Payload);

/** A bill of materials was restored. */
export const Restored = DomainEvent.make("manufacturing.bill-of-materials.restored", Payload);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Activated,
  Retired,
  Archived,
  Restored,
]);
