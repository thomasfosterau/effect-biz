/**
 * An allocation: some of a customer's credit, set against something that they
 * owe. It takes as much off both, so it changes what is settled and never what
 * the customer owes in all.
 *
 * It is `applied` until it is `undone`. Neither is ever taken out again, so
 * that what was settled on a day stays known.
 *
 * See {@link CreateInput} for an example.
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Receivable from "./Receivable.js";

/** The kind of entity an allocation is: what errors, events and policies name. */
export const ENTITY = "Allocation";

/** The id of an allocation. */
export const AllocationId = Id.make("AllocationId");

/** The id of an allocation. */
export type AllocationId = typeof AllocationId.Type;

/** Whether an allocation counts still. */
export const Status = Schema.Literals(["applied", "undone"]);

/** Whether an allocation counts still. */
export type Status = typeof Status.Type;

/** Some of a credit, set against something owed. */
export class Allocation extends Schema.Class<Allocation, { readonly brand: unique symbol }>(
  "@effect-biz/receivables/Allocation/Allocation",
)({
  /** Its id. */
  id: AllocationId,
  /** The company that is owed. */
  companyId: Tenancy.CompanyId,
  /** The receivable that is settled by it. */
  owedId: Receivable.ReceivableId,
  /** The credit that it uses. */
  creditId: Receivable.ReceivableId,
  /** How much, in the currency of both. */
  amount: Money.Money,
  /** What it takes off what is owed in the company's base currency, at that document's rate. */
  base: Money.Money,
  /** What it takes off the credit in the base currency, at the credit's own rate. The difference is what the exchange rate did. */
  creditBase: Money.Money,
  /** The day it counts from. */
  on: CalendarDate.CalendarDate,
  /** Whether it counts still. */
  status: Status,
  /** That it was undone. */
  undone: Schema.OptionFromNullOr(Receivable.TakenBack),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** What an allocation's status is, given the rest of it. */
export const statusOf = ({ undone }: Pick<Allocation, "undone">): Status =>
  Option.isSome(undone) ? "undone" : "applied";

/** An amount above zero. */
export const Amount = Money.Money.check(
  Schema.makeFilter(({ amount }: Money.Money) => BigDecimal.isPositive(amount), {
    identifier: "AllocatedAmount",
    title: "Allocated amount",
    description: "An amount above zero",
    expected: "an amount above zero",
  }),
);

/**
 * What to set against what: as much as the two allow, unless given an
 * `amount`.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as Allocation from "@thomasfosterau/effect-biz/receivables/Allocation";
 *
 * const isInput = Schema.is(Schema.toEncoded(Allocation.CreateInput));
 * const owedId = "0190a6e4-1c2d-7abc-8def-000000000001";
 * const creditId = "0190a6e4-1c2d-7abc-8def-000000000002";
 * console.log(isInput({ owedId, creditId }), isInput({ owedId })); // true false
 * ```
 */
export const CreateInput = Schema.Struct({
  /** What is owed. */
  owedId: Receivable.ReceivableId,
  /** The credit. */
  creditId: Receivable.ReceivableId,
  /** How much: all that is left of the lesser unless given. */
  amount: Schema.optionalKey(Amount),
  /** The day it counts from: today unless given, and never before either. */
  on: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** What to set against what. */
export type CreateInput = typeof CreateInput.Type;

/** How to undo an allocation. */
export const UndoInput = Schema.Struct({
  /** The day it is undone on: today unless given, and never before its own. */
  on: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** How to undo an allocation. */
export type UndoInput = typeof UndoInput.Type;

/** Which allocations to find: those that meet every condition given. */
export type AllocationQuery = Query.Query<Allocation>;
