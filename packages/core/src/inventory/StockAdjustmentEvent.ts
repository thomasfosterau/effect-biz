/**
 * The events recorded of adjustments, each at version 1. A payload carries
 * ids and the reason's code.
 *
 * See {@link Posted} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as Schema from "effect/Schema";
import * as DomainEvent from "../DomainEvent.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";
import * as StockAdjustment from "./StockAdjustment.js";
import * as StockRecord from "./StockRecord.js";

const Named = Schema.Struct({
  adjustmentId: StockAdjustment.AdjustmentId,
  number: NumberSequence.DocumentNumber,
  companyId: Tenancy.CompanyId,
  warehouseId: Location.WarehouseId,
  reason: StockRecord.ReasonCode,
});

/** What every event says of an adjustment. */
export const payloadOf = (each: StockAdjustment.StockAdjustment): typeof Named.Type => ({
  adjustmentId: each.id,
  number: each.number,
  companyId: each.companyId,
  warehouseId: each.warehouseId,
  reason: each.reason,
});

/**
 * What a warehouse has was changed.
 *
 * @example
 * ```ts
 * import * as StockAdjustmentEvent from "@thomasfosterau/effect-biz/inventory/StockAdjustmentEvent";
 *
 * console.log(StockAdjustmentEvent.Posted.type); // "inventory.adjustment.posted"
 * ```
 */
export const Posted = DomainEvent.make("inventory.adjustment.posted", Named);

/** There is a new draft of an adjustment. */
export const Created = DomainEvent.make("inventory.adjustment.created", Named);

/** A draft changed, or an adjustment is a draft again. */
export const Updated = DomainEvent.make("inventory.adjustment.updated", Named);

/** An adjustment waits for approval. */
export const Submitted = DomainEvent.make("inventory.adjustment.submitted", Named);

/** An approver rejected an adjustment. */
export const Rejected = DomainEvent.make("inventory.adjustment.rejected", Named);

/** An adjustment was cancelled. */
export const Cancelled = DomainEvent.make("inventory.adjustment.cancelled", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Posted,
  Created,
  Updated,
  Submitted,
  Rejected,
  Cancelled,
]);
