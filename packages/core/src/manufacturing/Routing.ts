/**
 * The routing: the work it takes a company to make some of a variant, one
 * operation after another. Each is one revision, as a bill of materials is,
 * and goes through the same life.
 *
 * | Status | Until |
 * | --- | --- |
 * | `draft` | it is activated |
 * | `active` | it is retired |
 * | `obsolete` | for good |
 *
 * See {@link inEffect} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Decimal from "../Decimal.js";
import * as Extension from "../Extension.js";
import * as Id from "../Id.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as BillOfMaterials from "./BillOfMaterials.js";
import * as Revisions from "./internal/revisions.js";
import * as WorkCentre from "./WorkCentre.js";

/** The kind of entity a routing is: what errors, events and policies name. */
export const ENTITY = "Routing";

/** The id of a routing: one revision of how something is made. */
export const RoutingId = Id.make("RoutingId");

/** The id of a routing. */
export type RoutingId = typeof RoutingId.Type;

/** The most operations a routing may have. */
export const maxOperations = 200;

/** Zero or more minutes, to the fraction. */
export const Minutes = Decimal.Decimal.check(
  Schema.makeFilter((minutes: BigDecimal.BigDecimal) => !BigDecimal.isNegative(minutes), {
    identifier: "Minutes",
    title: "Minutes",
    description: "Zero or more minutes",
    expected: "zero or more minutes",
  }),
);

/** Zero or more minutes. */
export type Minutes = typeof Minutes.Type;

const operation = {
  /** What a bill's component names it by, which no other operation of the routing has: `"ASSEMBLE"`. */
  code: BillOfMaterials.Text,
  /** Where it is done. */
  workCentreId: WorkCentre.WorkCentreId,
  /** How long it takes to get ready, once however much is made. */
  setupMinutes: Minutes,
  /** How long the work itself takes for the routing's whole quantity. */
  runMinutes: Minutes,
  /** How long the work waits at the work centre first. */
  queueMinutes: Minutes,
  /** How long it takes to go on to the next, drying or cooling included. */
  moveMinutes: Minutes,
  /** How it is done, for whoever does it. */
  instructions: Schema.OptionFromNullOr(BillOfMaterials.Text),
};

/** One step of the work. */
export const Operation = Schema.Struct(operation);

/** One step of the work. */
export type Operation = typeof Operation.Type;

/** How a company makes some of a variant. */
export class Routing extends Schema.Class<Routing, { readonly brand: unique symbol }>(
  "@effect-biz/manufacturing/Routing/Routing",
)({
  /** Its id. */
  id: RoutingId,
  /** The company that makes it. */
  companyId: Tenancy.CompanyId,
  /** What is made. */
  variantId: Product.VariantId,
  /** The variant's product. */
  productId: Product.ProductId,
  /** Which of the variant's routings in the company it is. */
  revision: BillOfMaterials.Revision,
  /** Where it is in its life. */
  status: BillOfMaterials.Status,
  /** How much of the variant its run times are for: a usual batch, whose setups are shared by all of it in what one costs. */
  quantity: BillOfMaterials.PositiveQuantity,
  /** What is done, in this order. */
  operations: Schema.Array(Operation),
  /** A remark, such as what this revision changes. */
  note: Schema.OptionFromNullOr(BillOfMaterials.Text),
  /** The first day it is in effect, once it is active. */
  validFrom: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** The last day it is in effect, if it has one. */
  validUntil: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** Extension fields, by namespace. */
  extensions: Extension.Extensions,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** An operation, as a command gives it. Times that are not given are none. */
export const OperationInput = Schema.Struct({
  /** What a bill's component names it by. */
  code: operation.code,
  /** Where it is done. */
  workCentreId: operation.workCentreId,
  /** How long it takes to get ready. */
  setupMinutes: Schema.optionalKey(Minutes),
  /** How long the work itself takes for the routing's whole quantity. */
  runMinutes: Schema.optionalKey(Minutes),
  /** How long the work waits at the work centre first. */
  queueMinutes: Schema.optionalKey(Minutes),
  /** How long it takes to go on to the next. */
  moveMinutes: Schema.optionalKey(Minutes),
  /** How it is done. */
  instructions: Schema.optionalKey(BillOfMaterials.Text),
});

/** An operation, as a command gives it. */
export type OperationInput = typeof OperationInput.Type;

/** What is done, in order, as a command gives it. */
export const Operations = Schema.Array(OperationInput).check(
  Schema.isMaxLength(maxOperations),
  Schema.makeFilter(
    (operations: ReadonlyArray<OperationInput>) =>
      Array.dedupe(Array.map(operations, ({ code }) => code)).length === operations.length,
    {
      identifier: "RoutingOperations",
      title: "Operations",
      description: "Operations, each with a code of its own",
      expected: "operations that each have a code of their own",
    },
  ),
);

/** What is done, in order, as a command gives it. */
export type Operations = typeof Operations.Type;

/** What a new routing is given. It is a draft, of the next revision, unless it is put into effect at once. */
export const CreateInput = Schema.Struct({
  /** What is made. */
  variantId: Product.VariantId,
  /** How much of it the run times are for. */
  quantity: BillOfMaterials.PositiveQuantity,
  /** What is done, in order. */
  operations: Schema.optionalKey(Operations),
  /** A remark. */
  note: Schema.optionalKey(BillOfMaterials.Text),
  /** Extension fields, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
  /** Puts it into effect at once, for these days, in place of leaving it a draft. */
  activate: Schema.optionalKey(BillOfMaterials.ActivateInput),
});

/** What a new routing is given. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a draft: a field left out stays as it is, and the operations replace those there are. */
export const UpdateInput = Schema.Struct({
  /** How much of the variant the run times are for. */
  quantity: Schema.optionalKey(BillOfMaterials.PositiveQuantity),
  /** What is done, in order. */
  operations: Schema.optionalKey(Operations),
  /** A remark; `None` removes it. */
  note: Schema.optionalKey(Schema.OptionFromNullOr(BillOfMaterials.Text)),
  /** Extension fields to set, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What to change of a draft. */
export type UpdateInput = typeof UpdateInput.Type;

/** Which routings to find: those that meet every condition given. */
export interface RoutingQuery extends Query.Query<Routing> {
  /** They have an operation at one of these work centres. */
  readonly workCentreIds?: ReadonlyArray<WorkCentre.WorkCentreId>;
}

/**
 * Which of one variant's routings in a company is in effect on a day, by the
 * rule of `BillOfMaterials.inEffect`: the active one that started last.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Routing from "@thomasfosterau/effect-biz/manufacturing/Routing";
 *
 * // Of the routings of one variant, as `Routings.find` gives them:
 * export const stepsOn = (routings: ReadonlyArray<Routing.Routing>, day: string) =>
 *   Option.match(Routing.inEffect(routings, CalendarDate.CalendarDate.make(day)), {
 *     onNone: () => 0,
 *     onSome: ({ operations }) => operations.length,
 *   });
 *
 * console.log(stepsOn([], "2026-07-01")); // 0
 * ```
 */
export const inEffect = (
  routings: ReadonlyArray<Routing>,
  on: CalendarDate.CalendarDate,
): Option.Option<Routing> => Revisions.inEffect(routings, on);
