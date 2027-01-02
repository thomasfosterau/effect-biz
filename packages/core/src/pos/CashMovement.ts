/**
 * A cash movement: cash that went in or out of a register's drawer other than
 * by a sale or a refund, or a drawer that was opened for neither. It never
 * changes.
 *
 * | Kind | What happened |
 * | --- | --- |
 * | `paid-in` | cash was put in, such as more change |
 * | `paid-out` | cash was spent from the drawer, such as on milk |
 * | `dropped` | cash was taken to the safe or the bank |
 * | `no-sale` | the drawer was opened, and no cash moved |
 *
 * See {@link MoveInput} for an example.
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as Tenancy from "../Tenancy.js";
import * as Register from "./Register.js";

/** The kind of entity a movement is. */
export const ENTITY = "CashMovement";

/** A movement's id. */
export const CashMovementId = Id.make("CashMovementId");

/** A movement's id. */
export type CashMovementId = typeof CashMovementId.Type;

/** Which way cash went. */
export const Direction = Schema.Literals(["paid-in", "paid-out", "dropped"]);

/** Which way cash went. */
export type Direction = typeof Direction.Type;

/** What happened. */
export const Kind = Schema.Literals([...Direction.literals, "no-sale"]);

/** What happened. */
export type Kind = typeof Kind.Type;

/** Why, as somebody wrote it. */
export const Reason = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(500));

/** Why, as somebody wrote it. */
export type Reason = typeof Reason.Type;

/** Something that happened to a drawer besides sales and refunds. */
export class CashMovement extends Schema.Class<CashMovement, { readonly brand: unique symbol }>(
  "@effect-biz/pos/CashMovement/CashMovement",
)({
  /** Its id. */
  id: CashMovementId,
  /** The company whose drawer it is. */
  companyId: Tenancy.CompanyId,
  /** The shift it happened in. */
  shiftId: Register.ShiftId,
  /** What happened. */
  kind: Kind,
  /** How much cash moved, above zero: none when the drawer was only opened. */
  amount: Schema.OptionFromNullOr(Money.Money),
  /** Why. */
  reason: Schema.OptionFromNullOr(Reason),
  /** Who did it, and when. */
  audit: Audit.AuditFields,
}) {}

/**
 * Cash that goes in or out of a drawer.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as CashMovement from "@thomasfosterau/effect-biz/pos/CashMovement";
 *
 * const isInput = (value: string) =>
 *   Schema.decodeUnknownExit(CashMovement.MoveInput)({
 *     kind: "paid-out",
 *     amount: { amount: value, currency: "AUD" },
 *     reason: "Milk",
 *   })._tag === "Success";
 * console.log(isInput("4.50"), isInput("-4.50")); // true false
 * ```
 */
export const MoveInput = Schema.Struct({
  /** Which way it goes. */
  kind: Direction,
  /** How much: above zero, in the shift's currency. */
  amount: Money.Money.check(
    Schema.makeFilter(({ amount }: Money.Money) => BigDecimal.isPositive(amount), {
      identifier: "PositiveMoney",
      title: "Amount",
      description: "An amount above zero",
      expected: "an amount above zero",
    }),
  ),
  /** Why. */
  reason: Reason,
});

/** Cash that goes in or out of a drawer. */
export type MoveInput = typeof MoveInput.Type;
