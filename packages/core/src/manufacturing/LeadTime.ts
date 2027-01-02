/**
 * How long it takes to make some of a variant: which days each operation of
 * its routing is done on, through the working hours of its work centres.
 *
 * The operations follow one another, each on one station, so a batch moves on
 * as a whole. What else the work centres have to do is not looked at:
 * `WorkLoad` says that.
 *
 * See {@link LeadTime} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Decimal from "../Decimal.js";
import * as BillOfMaterials from "./BillOfMaterials.js";
import * as Routing from "./Routing.js";
import * as WorkCentre from "./WorkCentre.js";

/** Something to make, and when. */
export const Job = Schema.Struct({
  /** What is made. */
  variantId: Product.VariantId,
  /** How much of it, in any unit its product converts. */
  quantity: BillOfMaterials.PositiveQuantity,
  /** The routing to make it by, whatever its status: the one in effect on the day unless given. */
  routingId: Schema.optionalKey(Routing.RoutingId),
  /** The day the work may start: today, in the company's time zone, unless `due` is given. */
  from: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The day at whose end it is to be done, in place of `from`: the work then starts as late as it can. */
  due: Schema.optionalKey(CalendarDate.CalendarDate),
}).check(
  Schema.makeFilter(
    ({ from, due }: { readonly from?: string; readonly due?: string }) =>
      from === undefined || due === undefined,
    {
      identifier: "ManufacturingJob",
      title: "Job",
      description: "Something to make, from one day or by another",
      expected: "either the day it starts or the day it is due",
    },
  ),
);

/** Something to make, and when. */
export type Job = typeof Job.Type;

/** When an operation is done. */
export const OperationTime = Schema.Struct({
  /** The operation's code. */
  operation: BillOfMaterials.Text,
  /** Where it is done. */
  workCentreId: WorkCentre.WorkCentreId,
  /** The day its setup begins, once it has queued. */
  startsOn: CalendarDate.CalendarDate,
  /** The day its run ends, before it moves on. */
  endsOn: CalendarDate.CalendarDate,
  /** How long its setup and run take, at the work centre's efficiency. */
  minutes: Decimal.Decimal,
});

/** When an operation is done. */
export type OperationTime = typeof OperationTime.Type;

/**
 * How long it takes to make some of a variant. Minutes are of working time,
 * rounded half-even to 8 decimals.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as LeadTime from "@thomasfosterau/effect-biz/manufacturing/LeadTime";
 *
 * export const describe = ({ startsOn, endsOn }: LeadTime.LeadTime) => `${startsOn} to ${endsOn}`;
 *
 * console.log(Schema.isSchema(LeadTime.LeadTime)); // true
 * ```
 */
export const LeadTime = Schema.Struct({
  /** What is made. */
  variantId: Product.VariantId,
  /** The routing that it is made by. */
  routingId: Routing.RoutingId,
  /** The first day of it, waiting included. */
  startsOn: CalendarDate.CalendarDate,
  /** The last day of it. */
  endsOn: CalendarDate.CalendarDate,
  /** How long all of it takes: queues, setups, runs and moves. */
  minutes: Decimal.Decimal,
  /** When each operation is done, in order. */
  operations: Schema.Array(OperationTime),
});

/** How long it takes to make some of a variant. */
export type LeadTime = typeof LeadTime.Type;
