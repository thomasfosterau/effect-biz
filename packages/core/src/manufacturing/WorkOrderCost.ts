/**
 * What a work order costs beside the stock it moves, which inventory values:
 * what it was to cost when it was released, its work as it is reported, what
 * it takes that is never in stock, and the difference that closing it
 * expenses. Records are never changed; they add up.
 *
 * They are apart from the order, as more people read orders than may see what
 * they cost.
 *
 * See {@link Report} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as BillOfMaterials from "./BillOfMaterials.js";
import * as WorkOrder from "./WorkOrder.js";

/** The kind of entity a record is: what errors name. */
export const ENTITY = "WorkOrderCost";

/** The id of a record of costs. */
export const WorkOrderCostId = Id.make("WorkOrderCostId");

/** The id of a record of costs. */
export type WorkOrderCostId = typeof WorkOrderCostId.Type;

/**
 * What a record is of: what the order was `planned` to cost, what was `spent`
 * on it, or the difference that was `expensed` when it was closed.
 */
export const Kind = Schema.Literals(["planned", "spent", "expensed"]);

/** What a record is of. */
export type Kind = typeof Kind.Type;

/** What money is spent on: what is used up, people, machines, and what else a work centre costs. */
export const Element = Schema.Literals(["material", "labour", "machine", "overhead"]);

/** What money is spent on. */
export type Element = typeof Element.Type;

/** Some of a cost. */
export const Line = Schema.Struct({
  /** What it is spent on; `None` for what is expensed, which is of all of them. */
  element: Schema.OptionFromNullOr(Element),
  /** The component that it is for. */
  lineId: Schema.OptionFromNullOr(WorkOrder.LineId),
  /** The code of the operation that it is for. */
  operation: Schema.OptionFromNullOr(BillOfMaterials.Text),
  /** What it comes to, in the company's base currency; `None` when nothing said what the component costs. */
  amount: Schema.OptionFromNullOr(Money.Money),
});

/** Some of a cost. */
export type Line = typeof Line.Type;

/**
 * What one command on a work order cost, beside the stock that it moved.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as WorkOrderCost from "@thomasfosterau/effect-biz/manufacturing/WorkOrderCost";
 *
 * console.log(Schema.is(WorkOrderCost.Kind)("expensed")); // true
 * ```
 */
export class WorkOrderCost extends Schema.Class<WorkOrderCost, { readonly brand: unique symbol }>(
  "@effect-biz/manufacturing/WorkOrderCost/WorkOrderCost",
)({
  /** Its id. */
  id: WorkOrderCostId,
  /** The company that makes the order. */
  companyId: Tenancy.CompanyId,
  /** The order. */
  workOrderId: WorkOrder.WorkOrderId,
  /** What it is of. */
  kind: Kind,
  /** What it comes to, in parts. */
  lines: Schema.Array(Line),
  /** Who recorded it, and when. */
  audit: Audit.AuditFields,
}) {}

/** Which records to find. */
export type WorkOrderCostQuery = Query.Query<WorkOrderCost>;

const planned = Schema.OptionFromNullOr(Money.Money);

/**
 * What a work order cost, against what it was to cost. Every amount is in the
 * company's base currency.
 *
 * @example
 * ```ts
 * import { BigDecimal } from "effect";
 * import type * as WorkOrderCost from "@thomasfosterau/effect-biz/manufacturing/WorkOrderCost";
 *
 * // Whether an order cost more than what it made went into stock at.
 * export const isOver = ({ difference }: WorkOrderCost.Report) =>
 *   BigDecimal.isPositive(difference.amount);
 * ```
 */
export const Report = Schema.Struct({
  /** The order. */
  workOrderId: WorkOrder.WorkOrderId,
  /** What was spent on each thing, and was to be for the whole order. */
  elements: Schema.Array(Schema.Struct({ element: Element, planned, spent: Money.Money })),
  /** What the whole order was to cost; `None` before it is released, or when something had no cost then. */
  planned,
  /** What was spent on it so far: the stock that it took, its work, and what else it used. */
  spent: Money.Money,
  /** What all that it made went into stock at, by-products included. */
  made: Money.Money,
  /** What was spent beyond that: what is in progress, until closing the order expenses it. */
  difference: Money.Money,
  /** Components that it took and nothing said the cost of: what was spent is that much more. */
  uncosted: Schema.Array(WorkOrder.LineId),
  /** What is behind it, beside what inventory valued. */
  records: Schema.Array(WorkOrderCost),
});

/** What a work order cost, against what it was to cost. */
export type Report = typeof Report.Type;
