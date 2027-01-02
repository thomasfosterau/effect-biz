/**
 * A receivable: one amount that a customer is to pay a company on a day, such
 * as an instalment of an invoice, or a credit of theirs that takes something
 * off, such as a credit note. It is recorded for the document that it follows
 * from. Credits are set against what is owed by an `Allocation`, which changes
 * what is left of both.
 *
 * Its status follows from the rest of it ({@link statusOf}):
 *
 * | Status | Meaning |
 * | --- | --- |
 * | `open` | some of it is left |
 * | `settled` | nothing is left: it is paid, or the credit is used up |
 * | `cancelled` | its document was taken back |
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

/** The kind of entity a receivable is: what errors, events and policies name. */
export const ENTITY = "Receivable";

/** The id of a receivable. */
export const ReceivableId = Id.make("ReceivableId");

/** The id of a receivable. */
export type ReceivableId = typeof ReceivableId.Type;

/** What is `owed` by the customer, or a `credit` of theirs, which takes off from it. */
export const Kind = Schema.Literals(["owed", "credit"]);

/** What is owed, or a credit. */
export type Kind = typeof Kind.Type;

/** Where a receivable is in its life. */
export const Status = Schema.Literals(["open", "settled", "cancelled"]);

/** Where a receivable is in its life. */
export type Status = typeof Status.Type;

/** Text that is not blank and has no space around it. */
export const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** Text somebody wrote. */
export type Text = typeof Text.Type;

/** That something was taken back: when, by whom, and the day it counts from. */
export const TakenBack = Schema.Struct({
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** The id of who did it. */
  by: Schema.String,
  /** The day it counts from: never before what is taken back. */
  on: CalendarDate.CalendarDate,
});

/** That something was taken back. */
export type TakenBack = typeof TakenBack.Type;

/** An amount that a customer is to pay on a day, or a credit of theirs. */
export class Receivable extends Schema.Class<Receivable, { readonly brand: unique symbol }>(
  "@effect-biz/receivables/Receivable/Receivable",
)({
  /** Its id. */
  id: ReceivableId,
  /** The company that is owed it. */
  companyId: Tenancy.CompanyId,
  /** Who owes it. */
  customerId: Party.PartyId,
  /** Whether it is owed, or a credit. */
  kind: Kind,
  /** The document that it follows from: an `Invoice`, say. */
  ...EntityRef.fields,
  /** Which of the document's instalments it is, from 1. */
  instalment: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  /** The company's own number for the document. */
  number: Text,
  /** What the customer is in the company's accounts, as the document had it, for the account it is owed on. */
  accountCategory: Schema.OptionFromNullOr(Text),
  /** The currency it is to be paid in. */
  currency: Currency.CurrencyCode,
  /** What it came to when it was recorded: above zero, of a credit too. */
  amount: Money.Money,
  /** That in the company's base currency, at the document's rate. */
  base: Money.Money,
  /** What is left of it: not paid yet, or not used yet. */
  outstanding: Money.Money,
  /** That in the company's base currency, still at the document's rate. */
  outstandingBase: Money.Money,
  /** The day it counts from: the document's own. */
  date: CalendarDate.CalendarDate,
  /** The day by which it is to be paid. A credit's is its own day. */
  dueOn: CalendarDate.CalendarDate,
  /** Where it is in its life. */
  status: Status,
  /** That its document was taken back. */
  cancelled: Schema.OptionFromNullOr(TakenBack),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/**
 * What a receivable's status is, given the rest of it.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as Receivable from "@thomasfosterau/effect-biz/receivables/Receivable";
 *
 * const AUD = Currency.make("AUD");
 * const left = Money.make(Decimal.make("20"), AUD);
 * console.log(Receivable.statusOf({ outstanding: left, cancelled: Option.none() })); // "open"
 * console.log(Receivable.statusOf({ outstanding: Money.zero(AUD), cancelled: Option.none() })); // "settled"
 * ```
 */
export const statusOf = ({
  outstanding,
  cancelled,
}: Pick<Receivable, "outstanding" | "cancelled">): Status => {
  if (Option.isSome(cancelled)) return "cancelled";
  return Money.isZero(outstanding) ? "settled" : "open";
};

/** Which receivables to find: those that meet every condition given. */
export type ReceivableQuery = Query.Query<Receivable>;
