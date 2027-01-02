/**
 * A dimension: something a tenant tells its figures apart by, beside their
 * account. Cost centres are one, and projects another.
 *
 * {@link standard} has those that most businesses use.
 *
 * @module
 */

import type * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as DimensionSet from "../DimensionSet.js";
import * as Id from "../Id.js";
import * as Internal from "./internal/rules.js";

/** The kind of entity a dimension is: what errors, events and policies name. */
export const ENTITY = "Dimension";

/** The id of a dimension. */
export const DimensionId = Id.make("DimensionId");

/** The id of a dimension. */
export type DimensionId = typeof DimensionId.Type;

const Name = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200));

/** Whether each `line` has a value of its own, or every line of a `document` the same. */
export const Level = Schema.Literals(["line", "document"]);

/** Whether each line has a value of its own, or every line of a document the same. */
export type Level = typeof Level.Type;

const Day = Schema.OptionFromNullOr(CalendarDate.CalendarDate);

/** A dimension of a tenant, which all of its companies share. */
export class Dimension extends Schema.Class<Dimension, { readonly brand: unique symbol }>(
  "@effect-biz/dimensions/Dimension/Dimension",
)({
  /** Its id. */
  id: DimensionId,
  /** What a `DimensionSet` names it by. It never changes, and no other dimension of the tenant has it. */
  code: DimensionSet.Code,
  /** What people call it. */
  name: Name,
  /** Whether each line has a value of its own. It never changes. */
  level: Level,
  /** The first day that documents may have it. */
  validFrom: Day,
  /** The last day that documents may have it. */
  validTo: Day,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What a new dimension is made of. */
export const CreateInput = Schema.Struct({
  /** What a `DimensionSet` names it by. */
  code: DimensionSet.Code,
  /** What people call it. */
  name: Name,
  /** Whether each line has a value of its own; `line` when left out. */
  level: Schema.optionalKey(Level),
  /** The first day that documents may have it. */
  validFrom: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The last day that documents may have it. */
  validTo: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** What a new dimension is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a dimension; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** What people call it. */
  name: Schema.optionalKey(Name),
  /** The first day that documents may have it, or `None`. */
  validFrom: Schema.optionalKey(Day),
  /** The last day that documents may have it, or `None`. */
  validTo: Schema.optionalKey(Day),
});

/** What to change of a dimension. */
export type UpdateInput = typeof UpdateInput.Type;

/** Refuses a last day before the first (`dimensions.dates-reversed`). */
export const check = (
  dimension: Pick<Dimension, "validFrom" | "validTo">,
): Result.Result<void, BizError.BusinessRuleViolation> => Internal.checkValidity(dimension);

/** Whether documents of a day may have a dimension: it is not archived, and is valid on the day. */
export const isUsableOn = (
  dimension: Pick<Dimension, "id" | "validFrom" | "validTo" | "audit">,
  on: CalendarDate.CalendarDate,
): boolean => !Audit.isArchived(dimension) && Internal.isValidOn(dimension, on);

/**
 * The dimensions that most businesses use, for a host to create those it
 * wants of. Nothing treats them differently from a tenant's own.
 *
 * @example
 * ```ts
 * import * as Dimension from "@thomasfosterau/effect-biz/dimensions/Dimension";
 *
 * console.log(Dimension.standard.map(({ code }) => code).join(", "));
 * // "department, cost-centre, project, warehouse, sales-channel"
 * ```
 */
export const standard: ReadonlyArray<CreateInput> = [
  { code: "department", name: "Department" },
  { code: "cost-centre", name: "Cost centre" },
  { code: "project", name: "Project" },
  { code: "warehouse", name: "Warehouse" },
  { code: "sales-channel", name: "Sales channel", level: "document" },
];
