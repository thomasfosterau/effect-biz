/**
 * The events recorded of work orders, each at version 1. A payload carries
 * ids, amounts and days, never what somebody wrote.
 *
 * See {@link Released} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as WorkOrder from "./WorkOrder.js";

const { fields } = WorkOrder.WorkOrder;

/** What every event says: which order, and what it is to make by when. */
export const Payload = Schema.Struct({
  /** The work order. */
  workOrderId: WorkOrder.WorkOrderId,
  /** Its number. */
  number: fields.number,
  /** The company that makes it. */
  companyId: fields.companyId,
  /** What is made. */
  variantId: fields.variantId,
  /** How much of it, in its product's own unit. */
  quantity: fields.quantity,
  /** Where its components are taken from, and it is put. */
  warehouseId: fields.warehouseId,
  /** What it is made for, if not for stock. */
  origin: fields.origin,
  /** The day the work is to start. */
  startsOn: fields.startsOn,
  /** The day it is to be done. */
  dueOn: fields.dueOn,
});

/** What every event says. */
export type Payload = typeof Payload.Type;

/** What every event says of a work order. */
export const payloadOf = ({
  id,
  number,
  companyId,
  variantId,
  quantity,
  warehouseId,
  origin,
  startsOn,
  dueOn,
}: WorkOrder.WorkOrder): Payload => ({
  workOrderId: id,
  number,
  companyId,
  variantId,
  quantity,
  warehouseId,
  origin,
  startsOn,
  dueOn,
});

/** A work order was planned. */
export const Created = DomainEvent.make("manufacturing.work-order.created", Payload);

/** A planned order was changed. */
export const Updated = DomainEvent.make("manufacturing.work-order.updated", Payload);

/**
 * A work order was released: its components are reserved, and the work may
 * start.
 *
 * @example
 * ```ts
 * import * as WorkOrderEvent from "@thomasfosterau/effect-biz/manufacturing/WorkOrderEvent";
 *
 * console.log(WorkOrderEvent.Released.type); // "manufacturing.work-order.released"
 * ```
 */
export const Released = DomainEvent.make("manufacturing.work-order.released", Payload);

/** A work order was cancelled, and what it had reserved is free again. */
export const Cancelled = DomainEvent.make("manufacturing.work-order.cancelled", Payload);

/** Every event of work orders, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Released,
  Cancelled,
]);
