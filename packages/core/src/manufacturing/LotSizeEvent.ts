/**
 * The events recorded of lot sizes, each at version 1.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as LotSize from "./LotSize.js";

const { fields } = LotSize.LotSize;

/** What every event says: which lot size, of what and where. */
export const Payload = Schema.Struct({
  /** The lot size. */
  lotSizeId: LotSize.LotSizeId,
  /** The company whose it is. */
  companyId: fields.companyId,
  /** The warehouse that gets it. */
  warehouseId: fields.warehouseId,
  /** What is made or bought. */
  variantId: fields.variantId,
});

/** What every event says. */
export type Payload = typeof Payload.Type;

/** What every event says of a lot size. */
export const payloadOf = ({ id, companyId, warehouseId, variantId }: LotSize.LotSize): Payload => ({
  lotSizeId: id,
  companyId,
  warehouseId,
  variantId,
});

/**
 * A lot size was created.
 *
 * @example
 * ```ts
 * import * as LotSizeEvent from "@thomasfosterau/effect-biz/manufacturing/LotSizeEvent";
 *
 * console.log(LotSizeEvent.Created.type); // "manufacturing.lot-size.created"
 * ```
 */
export const Created = DomainEvent.make("manufacturing.lot-size.created", Payload);

/** A lot size was changed. */
export const Updated = DomainEvent.make("manufacturing.lot-size.updated", Payload);

/** A lot size was archived. */
export const Archived = DomainEvent.make("manufacturing.lot-size.archived", Payload);

/** A lot size was restored. */
export const Restored = DomainEvent.make("manufacturing.lot-size.restored", Payload);

/** Every event of lot sizes, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
