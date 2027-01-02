/**
 * A payment batch: what a company pays several payees in one go, usually
 * through a file that its bank takes. Each payment of it pays one payee for
 * some payables, less the credits taken off them, into one account.
 *
 * A payable is in one batch at a time, from when the batch is a draft. Its
 * status follows from the rest of it ({@link statusOf}):
 *
 * | Status | Meaning |
 * | --- | --- |
 * | `draft` | it is being put together |
 * | `submitted` | it waits for approval |
 * | `approved` | it may be exported |
 * | `exported` | the bank may have it, and nobody has said yet what came of it |
 * | `completed` | the bank has paid it, but for the payments it rejected |
 * | `cancelled` | it was dropped before it was exported |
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
import * as ExchangeRate from "../ExchangeRate.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import type * as Query from "../Query.js";
import * as Rate from "../Rate.js";
import * as Tenancy from "../Tenancy.js";
import * as ApprovalRequest from "../workflow/ApprovalRequest.js";
import * as Payable from "./Payable.js";
import * as PayeeAccount from "./PayeeAccount.js";

/** The kind of entity a batch is: what errors, events, policies and approvals name. */
export const ENTITY = "PaymentBatch";

/** The kind of document that a company's `NumberSequence` numbers batches by. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("payables.payment-batch");

/** Where a batch is in its life. */
export const Status = Schema.Literals([
  "draft",
  "submitted",
  "approved",
  "exported",
  "completed",
  "cancelled",
]);

/** Where a batch is in its life. */
export type Status = typeof Status.Type;

/** What became of one payment: `returned` is one that was paid, and whose money came back. */
export const Outcome = Schema.Literals(["pending", "paid", "rejected", "returned"]);

/** What became of one payment. */
export type Outcome = typeof Outcome.Type;

/** What a payment pays of one payable, or takes off for a credit. */
export const Item = Schema.Struct({
  /** The payable. */
  payableId: Payable.PayableId,
  /** Whether it is owed, or a credit. */
  kind: Payable.Kind,
  /** How much of it: above zero, of a credit too. */
  amount: Money.Money,
  /** Once it was paid, what that was of the payable's `base`, at the rate of its document. */
  base: Schema.OptionFromNullOr(Money.Money),
  /** What the payee knows it by. */
  reference: Payable.Text,
});

/** What a payment pays of one payable. */
export type Item = typeof Item.Type;

/** What one payee is paid. */
export const Payment = Schema.Struct({
  /** Its id, which tells it from the batch's others. */
  id: Payable.PaymentId,
  /** Who is paid, as it was when the batch was put together. */
  payeeId: Party.PartyId,
  /** The account it goes into. */
  accountId: PayeeAccount.PayeeAccountId,
  /** What it pays. */
  items: Schema.NonEmptyArray(Item),
  /** What is paid: what the items owe, less the credits. */
  amount: Money.Money,
  /** Once it was paid, what it cost in the company's base currency, at the batch's `rate`. */
  base: Schema.OptionFromNullOr(Money.Money),
  /** What became of it. */
  outcome: Outcome,
  /** The day it was paid, rejected or returned. */
  on: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** Why it was rejected or returned, where somebody said. */
  reason: Schema.OptionFromNullOr(Payable.Text),
});

/** What one payee is paid. */
export type Payment = typeof Payment.Type;

/** An approval that is waited for. */
export const Submission = Schema.Struct({
  /** The request of the workflow module. */
  requestId: ApprovalRequest.RequestId,
  /** When it was asked for. */
  at: Schema.DateTimeUtcFromString,
  /** The id of who asked. */
  by: Schema.String,
});

/** An approval that is waited for. */
export type Submission = typeof Submission.Type;

/** What a company pays several payees in one go. */
export class PaymentBatch extends Schema.Class<PaymentBatch, { readonly brand: unique symbol }>(
  "@effect-biz/payables/PaymentBatch/PaymentBatch",
)({
  /** Its id. */
  id: Payable.PaymentBatchId,
  /** The company that pays. */
  companyId: Tenancy.CompanyId,
  /** The company's number for it. */
  number: Payable.Text,
  /** The currency of every payment. */
  currency: Currency.CurrencyCode,
  /** The day that the bank is to pay on. */
  payOn: CalendarDate.CalendarDate,
  /** What each payee is paid. */
  payments: Schema.NonEmptyArray(Payment),
  /** What all of them come to. */
  total: Money.Money,
  /** Once somebody said what came of it, the rate to the company's base currency that it was paid at. */
  rate: Schema.OptionFromNullOr(ExchangeRate.ExchangeRate),
  /** Where it is in its life. */
  status: Status,
  /** The approval it waits for. */
  submission: Schema.OptionFromNullOr(Submission),
  /** That it may be exported. */
  approved: Schema.OptionFromNullOr(PayeeAccount.Mark),
  /** That its approval was refused last, until it is submitted again. */
  rejected: Schema.OptionFromNullOr(PayeeAccount.Mark),
  /** That its file was first written. */
  exported: Schema.OptionFromNullOr(PayeeAccount.Mark),
  /** That somebody said what came of it. */
  completed: Schema.OptionFromNullOr(PayeeAccount.Mark),
  /** That it was dropped. */
  cancelled: Schema.OptionFromNullOr(PayeeAccount.Mark),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** One payable that a batch is to pay. */
export const Chosen = Schema.Struct({
  /** The payable. */
  payableId: Payable.PayableId,
  /** How much of it: all that is left unless given. */
  amount: Schema.optionalKey(Money.Money),
});

/** One payable that a batch is to pay. */
export type Chosen = typeof Chosen.Type;

const fields = {
  /** What to pay, and the credits to take off: all of one currency. A payee is paid once for all of theirs. */
  payables: Schema.NonEmptyArray(Chosen),
  /** The accounts to pay into, for payees who have more than one verified account in the currency. */
  accounts: Schema.optionalKey(Schema.Array(PayeeAccount.PayeeAccountId)),
};

/** What a new batch is made of. */
export const CreateInput = Schema.Struct({
  ...fields,
  /** The day that the bank is to pay on. */
  payOn: CalendarDate.CalendarDate,
});

/** What a new batch is made of. */
export type CreateInput = typeof CreateInput.Type;

/** A change of a draft. What it pays is given as a whole. */
export const UpdateInput = Schema.Struct({
  payables: Schema.optionalKey(fields.payables),
  accounts: fields.accounts,
  payOn: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** A change of a draft. */
export type UpdateInput = typeof UpdateInput.Type;

/** A payment that did not go through. */
export const Refusal = Schema.Struct({
  /** The payment. */
  paymentId: Payable.PaymentId,
  /** Why, where the bank said. */
  reason: Schema.optionalKey(Payable.Text),
});

/** A payment that did not go through. */
export type Refusal = typeof Refusal.Type;

/** What the bank did with a batch. */
export const ConfirmInput = Schema.Struct({
  /** The day it paid: the batch's `payOn` unless given. */
  on: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The payments that it did not make. Every other was made. */
  rejected: Schema.optionalKey(Schema.Array(Refusal)),
  /**
   * What the bank gave for one of the batch's currency, in the company's base
   * currency: what `ExchangeRates` has for the day unless given. A batch in
   * the base currency takes none.
   */
  rate: Schema.optionalKey(Rate.Rate),
});

/** What the bank did with a batch. */
export type ConfirmInput = typeof ConfirmInput.Type;

/** A payment whose money came back after it was made. */
export const ReturnInput = Schema.Struct({
  ...Refusal.fields,
  /** The day it came back: today, where the company is, unless given. */
  on: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** A payment whose money came back. */
export type ReturnInput = typeof ReturnInput.Type;

/**
 * What a batch's status is, given the rest of it.
 *
 * @example
 * ```ts
 * import { DateTime, Option } from "effect";
 * import * as PaymentBatch from "@thomasfosterau/effect-biz/payables/PaymentBatch";
 *
 * const none = Option.none();
 * const mark = Option.some({ at: DateTime.makeUnsafe(0), by: "sam" });
 * const rest = { submission: none, completed: none, cancelled: none };
 * console.log(PaymentBatch.statusOf({ ...rest, approved: none, exported: none })); // "draft"
 * console.log(PaymentBatch.statusOf({ ...rest, approved: mark, exported: mark })); // "exported"
 * ```
 */
export const statusOf = ({
  submission,
  approved,
  exported,
  completed,
  cancelled,
}: Pick<
  PaymentBatch,
  "submission" | "approved" | "exported" | "completed" | "cancelled"
>): Status => {
  if (Option.isSome(cancelled)) return "cancelled";
  if (Option.isSome(completed)) return "completed";
  if (Option.isSome(exported)) return "exported";
  if (Option.isSome(approved)) return "approved";
  return Option.isSome(submission) ? "submitted" : "draft";
};

/** Which batches to find: those that meet every condition given. */
export type PaymentBatchQuery = Query.Query<PaymentBatch>;
