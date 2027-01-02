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
import * as StockMove from "../inventory/StockMove.js";
import * as WorkOrder from "./WorkOrder.js";
import * as WorkOrderCost from "./WorkOrderCost.js";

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

/** How much was done of a line of an order. */
export const Line = Schema.Struct({
  /** The line. */
  lineId: WorkOrder.LineId,
  /** What it is of. */
  variantId: fields.variantId,
  /** How much, in its product's own unit. */
  quantity: WorkOrder.Done.fields.quantity,
});

/** How much was done of a line of an order. */
export type Line = typeof Line.Type;

const postingId = Schema.OptionFromNullOr(StockMove.PostingId);

/** Components were taken for a work order. */
export const Consumed = DomainEvent.make(
  "manufacturing.work-order.consumed",
  Schema.Struct({
    ...Payload.fields,
    /** The posting that took them out of stock; `None` when inventory keeps none of them. */
    postingId,
    /** What was taken. */
    lines: Schema.Array(Line),
  }),
);

/** Time was reported of an operation. */
export const Reported = DomainEvent.make(
  "manufacturing.work-order.reported",
  Schema.Struct({
    ...Payload.fields,
    ...WorkOrder.ReportInput.fields,
  }),
);

const made = WorkOrder.Progress.fields.made;

/** Something was made for a work order. */
export const Produced = DomainEvent.make(
  "manufacturing.work-order.produced",
  Schema.Struct({
    ...Payload.fields,
    /** The posting that put it into stock; `None` when nothing went there. */
    postingId,
    /** How much was made this time that is good. */
    made,
    /** How much was made this time that is not. */
    scrapped: made,
    /** What came of its by-products. */
    byProducts: Schema.Array(Line),
  }),
);

/** A work order was completed: nothing more is made for it, and what it still had reserved is free. */
export const Completed = DomainEvent.make(
  "manufacturing.work-order.completed",
  Schema.Struct({
    ...Payload.fields,
    /** How much was made in all that is good. */
    made,
    /** How much was made in all that is not. */
    scrapped: made,
  }),
);

/** A work order was closed: nothing more is done for it, and what it cost is settled. */
export const Closed = DomainEvent.make("manufacturing.work-order.closed", Payload);

/** What an order spent, or what closing it expensed, was recorded: `WorkOrders.cost` says what it is. */
export const CostRecorded = DomainEvent.make(
  "manufacturing.work-order.cost-recorded",
  Schema.Struct({
    ...Payload.fields,
    /** The record. */
    costId: WorkOrderCost.WorkOrderCostId,
  }),
);

/** A work order was cancelled, and what it had reserved is free again. */
export const Cancelled = DomainEvent.make("manufacturing.work-order.cancelled", Payload);

/** Every event of work orders, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Released,
  Consumed,
  Reported,
  Produced,
  Completed,
  CostRecorded,
  Closed,
  Cancelled,
]);
