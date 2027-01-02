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
 * | `held` | it is owed, and is not to be paid for now: somebody held it, or its document is disputed |
 * | `paying` | a payment batch is to pay it, so no other may |
 * | `settled` | nothing is left of it |
 * | `cancelled` | it is owed no more |
 *
 * See {@link statusOf} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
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
export const Status = Schema.Literals(["open", "held", "paying", "settled", "cancelled"]);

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

/** That the company disputes the document, which holds it until that ends, whoever else does. */
export const Dispute = Schema.Struct(marked);

/** That the company disputes the document. */
export type Dispute = typeof Dispute.Type;

/** That nothing is owed any more, as the document was taken back. */
export const Cancellation = Schema.Struct({
  ...marked,
  /** The day it counts from: never before the payable's own. */
  on: CalendarDate.CalendarDate,
});

/** That nothing is owed any more. */
export type Cancellation = typeof Cancellation.Type;

/** The id of a payment batch. It is here as a payable names the one that pays it. */
export const PaymentBatchId = Id.make("PaymentBatchId");

/** The id of a payment batch. */
export type PaymentBatchId = typeof PaymentBatchId.Type;

/** The id of one payment of a batch. */
export const PaymentId = Id.make("PaymentId");

/** The id of one payment of a batch. */
export type PaymentId = typeof PaymentId.Type;

/** That a batch is to pay a payable. */
export const Paying = Schema.Struct({
  /** The batch. */
  batchId: PaymentBatchId,
  /** How much of the payable. */
  amount: Money.Money,
});

/** That a batch is to pay a payable. */
export type Paying = typeof Paying.Type;

/** What a payment took off a payable. */
export const Settlement = Schema.Struct({
  ...Paying.fields,
  /** The payment of the batch. */
  paymentId: PaymentId,
  /** What that was of the payable's `base`: the last of them takes all that is left of it. */
  base: Money.Money,
  /** The day it counts from: never before the payable's own. */
  on: CalendarDate.CalendarDate,
  /** The day that the money came back, if it did, and the amount was owed again. */
  returnedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
});

/** What a payment took off a payable. */
export type Settlement = typeof Settlement.Type;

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
  /** What the payee is in the company's accounts, as the document had it, for the account it is owed on. */
  accountCategory: Schema.OptionFromNullOr(Text),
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
  /** That its document is disputed. */
  disputed: Schema.OptionFromNullOr(Dispute),
  /** The batch that is to pay it. */
  paying: Schema.OptionFromNullOr(Paying),
  /** What payments took off it, those that came back included. */
  settlements: Schema.OptionFromNullOr(Schema.NonEmptyArray(Settlement)),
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
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as Payable from "@thomasfosterau/effect-biz/payables/Payable";
 *
 * const none = Option.none();
 * const outstanding = Money.make(Decimal.make("80"), Currency.make("AUD"));
 * const hold = Option.some({ at: DateTime.makeUnsafe(0), by: "sam", reason: none });
 * const rest = { outstanding, disputed: none, paying: none, cancelled: none };
 * console.log(Payable.statusOf({ ...rest, hold: none })); // "open"
 * console.log(Payable.statusOf({ ...rest, hold })); // "held"
 * ```
 */
export const statusOf = ({
  hold,
  disputed,
  cancelled,
  outstanding,
  paying,
}: Pick<Payable, "hold" | "disputed" | "cancelled" | "outstanding" | "paying">): Status => {
  if (Option.isSome(cancelled)) return "cancelled";
  if (Money.isZero(outstanding)) return "settled";
  if (Option.isSome(hold) || Option.isSome(disputed)) return "held";
  return Option.isSome(paying) ? "paying" : "open";
};

/** What payments have taken off a payable and has not come back. */
export const settlementsOf = ({
  settlements,
}: Pick<Payable, "settlements">): ReadonlyArray<Settlement> =>
  Array.filter(
    Option.getOrElse(settlements, () => Array.empty<Settlement>()),
    ({ returnedOn }) => Option.isNone(returnedOn),
  );

/** Which payables to find: those that meet every condition given. */
export type PayableQuery = Query.Query<Payable>;
