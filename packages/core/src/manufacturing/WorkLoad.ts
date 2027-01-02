/**
 * How much of a company's work centres some jobs take on each day of a period,
 * beside how much each has to give.
 *
 * Each job is put where its own lead time puts it, as though it were the only
 * one. A day whose load is over its capacity is where they don't fit.
 *
 * See {@link WorkLoad} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as Decimal from "../Decimal.js";
import * as LeadTime from "./LeadTime.js";
import * as WorkCentre from "./WorkCentre.js";

/** The most jobs that one question may be about. */
export const maxJobs = 500;

/** The most days that one question may be about. */
export const maxDays = 366;

/** Which jobs, and which days. */
export const LoadInput = Schema.Struct({
  /** What is to be made. */
  jobs: Schema.Array(LeadTime.Job).check(Schema.isMaxLength(maxJobs)),
  /** The first day to answer for. */
  from: CalendarDate.CalendarDate,
  /** The last day to answer for. */
  until: CalendarDate.CalendarDate,
  /** The work centres to answer for: every one that the jobs use, unless given. */
  workCentreIds: Schema.optionalKey(
    Schema.Array(WorkCentre.WorkCentreId).check(Schema.isMaxLength(maxJobs)),
  ),
}).check(
  Schema.makeFilter(
    ({ from, until }: { readonly from: CalendarDate.CalendarDate; readonly until: string }) =>
      from <= until && until < CalendarDate.addDays(from, maxDays),
    {
      identifier: "WorkLoadPeriod",
      title: "Period",
      description: "A period of no more than 366 days",
      expected: "a last day no earlier than the first, and within 366 days",
    },
  ),
);

/** Which jobs, and which days. */
export type LoadInput = typeof LoadInput.Type;

const minutes = {
  /** How long the jobs take there, setups included. */
  loadMinutes: Decimal.Decimal,
  /** How long it works, on all of its stations together. */
  capacityMinutes: Decimal.Decimal,
};

/** What a work centre has to do on a day that it works. */
export const DayLoad = Schema.Struct({
  /** The day. */
  on: CalendarDate.CalendarDate,
  ...minutes,
});

/** What a work centre has to do on a day that it works. */
export type DayLoad = typeof DayLoad.Type;

/** What a work centre has to do in the period. */
export const CentreLoad = Schema.Struct({
  /** The work centre. */
  workCentreId: WorkCentre.WorkCentreId,
  ...minutes,
  /** The same of each day that it works, in order. */
  days: Schema.Array(DayLoad),
});

/** What a work centre has to do in the period. */
export type CentreLoad = typeof CentreLoad.Type;

/**
 * What work centres have to do in a period. Minutes are rounded half-even to 8
 * decimals.
 *
 * @example
 * ```ts
 * import { Array, BigDecimal } from "effect";
 * import type * as WorkLoad from "@thomasfosterau/effect-biz/manufacturing/WorkLoad";
 *
 * // The days on which a work centre has more to do than it can.
 * export const overloaded = ({ days }: WorkLoad.CentreLoad) =>
 *   Array.filter(days, ({ loadMinutes, capacityMinutes }) =>
 *     BigDecimal.isGreaterThan(loadMinutes, capacityMinutes),
 *   );
 * ```
 */
export const WorkLoad = Schema.Struct({
  /** The first day. */
  from: CalendarDate.CalendarDate,
  /** The last day. */
  until: CalendarDate.CalendarDate,
  /** What each work centre has to do. */
  centres: Schema.Array(CentreLoad),
});

/** What work centres have to do in a period. */
export type WorkLoad = typeof WorkLoad.Type;
