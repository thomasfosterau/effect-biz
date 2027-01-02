/**
 * The event recorded of planning runs, at version 1. Its payload carries ids,
 * days and counts.
 *
 * See {@link Completed} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as PlanningRun from "./PlanningRun.js";

const { fields } = PlanningRun.PlanningRun;

/** What the event says: which run, and how much there is to see to. */
export const Payload = Schema.Struct({
  /** The run. */
  planningRunId: PlanningRun.PlanningRunId,
  /** The company whose stock it plans. */
  companyId: fields.companyId,
  /** The warehouse it plans. */
  warehouseId: fields.warehouseId,
  /** The day it was worked out. */
  on: fields.on,
  /** How many lines it has. */
  counts: fields.counts,
});

/** What the event says. */
export type Payload = typeof Payload.Type;

/** What the event says of a run. */
export const payloadOf = ({
  id,
  companyId,
  warehouseId,
  on,
  counts,
}: PlanningRun.PlanningRun): Payload => ({
  planningRunId: id,
  companyId,
  warehouseId,
  on,
  counts,
});

/**
 * A warehouse was planned.
 *
 * @example
 * ```ts
 * import * as PlanningRunEvent from "@thomasfosterau/effect-biz/manufacturing/PlanningRunEvent";
 *
 * console.log(PlanningRunEvent.Completed.type); // "manufacturing.planning-run.completed"
 * ```
 */
export const Completed = DomainEvent.make("manufacturing.planning-run.completed", Payload);

/** The work orders of a run were planned. It may be said again of one that is applied again. */
export const Applied = DomainEvent.make("manufacturing.planning-run.applied", Payload);

/** Every event of planning runs, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Completed,
  Applied,
]);
