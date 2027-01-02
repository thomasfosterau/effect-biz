/**
 * A planning run: what a warehouse is to make and buy, and by when, so that
 * all that is promised of its stock can leave on its day. It is worked out once,
 * from what there was to go by then, and never changes: the next run is another.
 *
 * A run has a {@link PlanLine} for each thing to do:
 *
 * | Kind | What to do |
 * | --- | --- |
 * | `make` | make some of it |
 * | `buy` | buy some of it |
 * | `expedite` | have what is already ordered come sooner |
 * | `defer` | have what is already ordered come later |
 * | `cancel` | cancel what is already ordered, as nothing needs it |
 * | `unplanned` | see why it can't be planned, as `reason` says |
 *
 * See {@link PlanLine} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Id from "../Id.js";
import * as IncomingStock from "../inventory/IncomingStock.js";
import * as Location from "../inventory/Location.js";
import * as StockRecord from "../inventory/StockRecord.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as BillOfMaterials from "./BillOfMaterials.js";

/** The kind of entity a planning run is: what errors, events and policies name. */
export const ENTITY = "PlanningRun";

/** The kind of entity a line of a plan is. */
export const LINE_ENTITY = "PlanLine";

/** The id of a planning run. */
export const PlanningRunId = Id.make("PlanningRunId");

/** The id of a planning run. */
export type PlanningRunId = typeof PlanningRunId.Type;

/** The id of a line of a plan. */
export const PlanLineId = Id.make("PlanLineId");

/** The id of a line of a plan. */
export type PlanLineId = typeof PlanLineId.Type;

/** What a line says to do. */
export const Kind = Schema.Literals(["make", "buy", "expedite", "defer", "cancel", "unplanned"]);

/** What a line says to do. */
export type Kind = typeof Kind.Type;

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** How many lines of each kind a plan has, and how many of all of them come too late. */
export const Counts = Schema.Struct({
  /** Things to make. */
  make: Count,
  /** Things to buy. */
  buy: Count,
  /** Things ordered that are needed sooner. */
  expedite: Count,
  /** Things ordered that are needed later. */
  defer: Count,
  /** Things ordered that nothing needs. */
  cancel: Count,
  /** Things that can't be planned. */
  unplanned: Count,
  /** Things to make or buy that can't be there in time. */
  late: Count,
});

/** How many lines of each kind a plan has. */
export type Counts = typeof Counts.Type;

/** How many lines are kept of one run. */
export const maxLines = 5000;

/** One run of planning, for one warehouse. */
export class PlanningRun extends Schema.Class<PlanningRun, { readonly brand: unique symbol }>(
  "@effect-biz/manufacturing/PlanningRun/PlanningRun",
)({
  /** Its id. */
  id: PlanningRunId,
  /** The company whose stock it plans. */
  companyId: Tenancy.CompanyId,
  /** The warehouse it plans. */
  warehouseId: Location.WarehouseId,
  /** The day it was worked out, in the company's time zone. Nothing is planned to be done before it. */
  on: CalendarDate.CalendarDate,
  /** How many lines it has. */
  counts: Counts,
  /** Who ran it, and when. */
  audit: Audit.AuditFields,
}) {}

/** Something that is already ordered: the line of a document that is to bring it. */
export const Supply = Schema.Struct({
  /** The kind of document. */
  kind: IncomingStock.Supply,
  /** The document. */
  documentId: StockRecord.Text,
  /** The line of it. */
  lineId: StockRecord.Text,
});

/** Something that is already ordered. */
export type Supply = typeof Supply.Type;

/** What a line of a plan says, whichever run it is of. */
export const plannedFields = {
  /** What to do. */
  kind: Kind,
  /** What it is about. */
  variantId: Product.VariantId,
  /** The variant's product. */
  productId: Product.ProductId,
  /** How much of it, in its product's own unit. */
  quantity: BillOfMaterials.PositiveQuantity,
  /**
   * The last day to see to it: when the work on it is to start, when it is to
   * be ordered, or the sooner of the days that it is needed and expected.
   */
  actBy: CalendarDate.CalendarDate,
  /** When it is there: once it is made or bought so, or as it is expected now. */
  dueOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** When it is needed; `None` when nothing needs it. */
  neededOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** Whether it is to be made or bought, and is there too late even so. */
  isLate: Schema.Boolean,
  /** The bill of materials that it is made by. */
  billOfMaterialsId: Schema.OptionFromNullOr(BillOfMaterials.BillOfMaterialsId),
  /** What is already ordered that it is about. */
  supply: Schema.OptionFromNullOr(Supply),
  /** The code of why it can't be planned: `"manufacturing.no-bill"`. */
  reason: Schema.OptionFromNullOr(Schema.String),
};

/**
 * One thing that a plan says to do.
 *
 * @example
 * ```ts
 * import { Array } from "effect";
 * import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as PlanningRun from "@thomasfosterau/effect-biz/manufacturing/PlanningRun";
 *
 * // What to order by a day.
 * export const toOrder = (
 *   lines: ReadonlyArray<PlanningRun.PlanLine>,
 *   by: CalendarDate.CalendarDate,
 * ) => Array.filter(lines, ({ kind, actBy }) => kind === "buy" && actBy <= by);
 *
 * console.log(PlanningRun.ENTITY); // "PlanningRun"
 * ```
 */
export class PlanLine extends Schema.Class<PlanLine, { readonly brand: unique symbol }>(
  "@effect-biz/manufacturing/PlanningRun/PlanLine",
)({
  /** Its id. */
  id: PlanLineId,
  /** The run that it is of. */
  runId: PlanningRunId,
  /** The company whose stock it is. */
  companyId: Tenancy.CompanyId,
  ...plannedFields,
  /** Who ran it, and when. */
  audit: Audit.AuditFields,
}) {}

/** What to plan. */
export const RunInput = Schema.Struct({
  /** The warehouse, which is the current company's. */
  warehouseId: Location.WarehouseId,
});

/** What to plan. */
export type RunInput = typeof RunInput.Type;

/** Which lines of a run to find: those that meet every condition given. */
export type PlanLineQuery = Query.Query<PlanLine>;
