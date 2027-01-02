/**
 * A payable: one amount that a company is to pay somebody on a day, such as
 * an instalment of a supplier's bill, or a credit that takes something off.
 * It is recorded for the document that it follows from, and never changes
 * with it: what happens to it after is added to it.
 *
 * Its status follows from the rest of it ({@link statusOf}):
 *
 * | Status | Meaning |
 * | --- | --- |
 * | `open` | it may be paid |
 * | `held` | it is owed, and is not to be paid for now |
 * | `cancelled` | it is owed no more |
 *
 * See {@link statusOf} for an example.
 *
 * @module
 */

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Currency from "../Currency.js";
import * as EntityRef from "../EntityRef.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as Party from "../party/Party.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";

/** The kind of entity a payable is: what errors, events and policies name. */
export const ENTITY = "Payable";

/** The id of a payable. */
export const PayableId = Id.make("PayableId");

/** The id of a payable. */
export type PayableId = typeof PayableId.Type;

/** What is `owed` to the payee, or a `credit` of theirs, which takes off from it. */
export const Kind = Schema.Literals(["owed", "credit"]);

/** What is owed, or a credit. */
export type Kind = typeof Kind.Type;

/** Where a payable is in its life. */
export const Status = Schema.Literals(["open", "held", "cancelled"]);

/** Where a payable is in its life. */
export type Status = typeof Status.Type;

/** Text that is not blank and has no space around it. */
export const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** Text somebody wrote. */
export type Text = typeof Text.Type;

/** When something was done, and by whom. */
const marked = {
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** The id of who did it. */
  by: Schema.String,
};

/** That a payable is not to be paid for now. */
export const Hold = Schema.Struct({
  ...marked,
  /** Why, where they said. */
  reason: Schema.OptionFromNullOr(Text),
});

/** That a payable is not to be paid for now. */
export type Hold = typeof Hold.Type;

/** That nothing is owed any more, as the document was taken back. */
export const Cancellation = Schema.Struct({
  ...marked,
  /** The day it counts from: never before the payable's own. */
  on: CalendarDate.CalendarDate,
});

/** That nothing is owed any more. */
export type Cancellation = typeof Cancellation.Type;

/** An amount to be paid to somebody on a day, or a credit of theirs. */
export class Payable extends Schema.Class<Payable, { readonly brand: unique symbol }>(
  "@effect-biz/payables/Payable/Payable",
)({
  /** Its id. */
  id: PayableId,
  /** The company that owes it. */
  companyId: Tenancy.CompanyId,
  /** Who is to be paid. */
  payeeId: Party.PartyId,
  /** Whether it is owed, or a credit. */
  kind: Kind,
  /** The document that it follows from: a `Bill`, say. */
  ...EntityRef.fields,
  /** Which of the document's instalments it is, from 1. */
  instalment: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  /** The company's own number for the document. */
  number: Text,
  /** What a payment of it quotes: the payee's own number for the document. */
  reference: Text,
  /** The currency it is to be paid in. */
  currency: Currency.CurrencyCode,
  /** What it came to when it was recorded: above zero, of a credit too. */
  amount: Money.Money,
  /** That in the company's base currency, at the document's rate. */
  base: Money.Money,
  /** What is left of it. */
  outstanding: Money.Money,
  /** The day it is owed from: the document's own. */
  date: CalendarDate.CalendarDate,
  /** The day by which it is to be paid. */
  dueOn: CalendarDate.CalendarDate,
  /** Where it is in its life. */
  status: Status,
  /** That it is not to be paid for now. */
  hold: Schema.OptionFromNullOr(Hold),
  /** That it is owed no more. */
  cancelled: Schema.OptionFromNullOr(Cancellation),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/**
 * What a payable's status is, given the rest of it.
 *
 * @example
 * ```ts
 * import { DateTime, Option } from "effect";
 * import * as Payable from "@thomasfosterau/effect-biz/payables/Payable";
 *
 * const none = Option.none();
 * const hold = Option.some({ at: DateTime.makeUnsafe(0), by: "sam", reason: none });
 * console.log(Payable.statusOf({ hold: none, cancelled: none })); // "open"
 * console.log(Payable.statusOf({ hold, cancelled: none })); // "held"
 * ```
 */
export const statusOf = ({ hold, cancelled }: Pick<Payable, "hold" | "cancelled">): Status => {
  if (Option.isSome(cancelled)) return "cancelled";
  return Option.isSome(hold) ? "held" : "open";
};

/** Which payables to find: those that meet every condition given. */
export type PayableQuery = Query.Query<Payable>;
