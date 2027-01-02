/**
 * The position model: a job in a company, which somebody holds or which is
 * vacant, and the position that it reports to.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as Decimal from "../Decimal.js";
import * as Id from "../Id.js";
import * as Tenancy from "../Tenancy.js";
import * as BigDecimal from "effect/BigDecimal";
import * as Schema from "effect/Schema";
import * as Department from "./Department.js";

/** The kind of entity a position is: what errors, events and policies name. */
export const ENTITY = "Position";

/** The id of a position. */
export const PositionId = Id.make("PositionId");

/** The id of a position. */
export type PositionId = typeof PositionId.Type;

const Title = Schema.Trimmed.check(Schema.isNonEmpty());

/** How many full-time people something takes: `1.5` is one, and another on half days. */
export const FullTimeEquivalent = Decimal.Decimal.check(
  Schema.makeFilter((value: BigDecimal.BigDecimal) => !BigDecimal.isNegative(value), {
    identifier: "FullTimeEquivalent",
    title: "Full-time equivalent",
    description: "A number of full-time people, zero or more",
    expected: "a decimal of zero or more",
  }),
);

/** How many full-time people something takes. */
export type FullTimeEquivalent = typeof FullTimeEquivalent.Type;

/** A job in a company, which several people may hold at once. */
export class Position extends Schema.Class<Position, { readonly brand: unique symbol }>(
  "@effect-biz/hr/Position/Position",
)({
  /** Its id. */
  id: PositionId,
  /** The company it is in. */
  companyId: Tenancy.CompanyId,
  /** The job title: `"Head of Sales"`. */
  title: Title,
  /** The department it is in. */
  departmentId: Schema.OptionFromNullOr(Department.DepartmentId),
  /** The position that it reports to. */
  reportsToId: Schema.OptionFromNullOr(PositionId),
  /** How many full-time people the company has budgeted for in it. */
  budget: FullTimeEquivalent,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What a new position is made of. */
export const CreateInput = Schema.Struct({
  /** The job title. */
  title: Title,
  /** The department it is in. */
  departmentId: Schema.optionalKey(Department.DepartmentId),
  /** The position that it reports to. */
  reportsToId: Schema.optionalKey(PositionId),
  /** How many full-time people it is budgeted for: one unless given. */
  budget: Schema.optionalKey(FullTimeEquivalent),
});

/** What a new position is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a position; what is left out stays. Its holders stay in the department they are in. */
export const UpdateInput = Schema.Struct({
  /** The job title. */
  title: Schema.optionalKey(Title),
  /** The department it is in, or `None`. */
  departmentId: Schema.optionalKey(Position.fields.departmentId),
  /** The position that it reports to, or `None`. */
  reportsToId: Schema.optionalKey(Position.fields.reportsToId),
  /** How many full-time people it is budgeted for. */
  budget: Schema.optionalKey(FullTimeEquivalent),
});

/** What to change of a position. */
export type UpdateInput = typeof UpdateInput.Type;
