/**
 * An invoice: what a company bills a customer, with its tax and when it is
 * due.
 *
 * Its status follows from the rest of it ({@link statusOf}):
 *
 * | Status | Until |
 * | --- | --- |
 * | `draft` | it is issued |
 * | `issued` | it is voided |
 * | `voided` | for good |
 *
 * A draft has no number, and everything on it can change. Issuing takes the
 * number and keeps what was sent: nothing but {@link Invoice.credited} and
 * {@link Invoice.voided} changes after.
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
import * as Extension from "../Extension.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import * as PartySnapshot from "../party/PartySnapshot.js";
import * as PaymentTerm from "../payment-terms/PaymentTerm.js";
import type * as Query from "../Query.js";
import * as Calculation from "../tax/Calculation.js";
import * as Conversion from "../tax/Conversion.js";
import * as Tenancy from "../Tenancy.js";
import * as Document from "./Document.js";

/** The entity kind of an invoice in events, errors and policies. */
export const ENTITY = "Invoice";

/** The kind of document that a company's `NumberSequence` numbers invoices by. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("invoicing.invoice");

/** The id of an invoice. */
export const InvoiceId = Id.make("InvoiceId");

/** The id of an invoice. */
export type InvoiceId = typeof InvoiceId.Type;

/** Where an invoice is in its life. */
export const Status = Schema.Literals(["draft", "issued", "voided"]);

/** Where an invoice is in its life. */
export type Status = typeof Status.Type;

/** That an invoice was voided. */
export const Voided = Schema.Struct({
  ...Document.Mark.fields,
  /** The day it is taken back on, in the books. */
  on: CalendarDate.CalendarDate,
});

/** That an invoice was voided. */
export type Voided = typeof Voided.Type;

/** An invoice. */
export class Invoice extends Schema.Class<Invoice, { readonly brand: unique symbol }>(
  "@effect-biz/invoicing/Invoice/Invoice",
)({
  /** Its id. */
  id: InvoiceId,
  /** The company that bills. */
  companyId: Tenancy.CompanyId,
  /** Its number, once it is issued. */
  number: Schema.OptionFromNullOr(NumberSequence.DocumentNumber),
  /** Where it is in its life. */
  status: Status,
  /** What asked for it, where a module raised it for another. */
  requestKey: Schema.OptionFromNullOr(Document.RequestKey),
  /** The customer. */
  customerId: Party.PartyId,
  /** The customer, as they were when it was issued, or when a draft was last changed. */
  billTo: PartySnapshot.PartySnapshot,
  /** The company, as it was when it was issued. */
  issuer: Schema.OptionFromNullOr(Document.Issuer),
  /** The customer's own reference, such as the number of their order. */
  customerReference: Schema.OptionFromNullOr(Document.Text),
  /** A remark on the whole of it for the customer. */
  note: Schema.OptionFromNullOr(Document.Text),
  /** The currency of every price. */
  currency: Currency.CurrencyCode,
  /** Whether the lines' amounts include the tax. */
  isTaxInclusive: Schema.Boolean,
  /** Its day, whose tax rates and exchange rate apply. A draft's is the day it was last worked out on. */
  date: CalendarDate.CalendarDate,
  /** The code of the payment terms that say when it is due. Without any it is due on its own day. */
  paymentTerms: Schema.OptionFromNullOr(PaymentTerm.Code),
  /** The day by which all of it is due. */
  dueOn: CalendarDate.CalendarDate,
  /** What is due when. */
  schedule: PaymentTerm.Schedule,
  /** What is billed. */
  lines: Schema.Array(Document.Line),
  /** The tax on it. A draft has none while the company's tax rules or rates leave a line out. */
  tax: Schema.OptionFromNullOr(Calculation.Calculation),
  /** What the customer owes: with the tax, where that is known. */
  total: Money.Money,
  /** What the customer is in the company's accounts, which says what account it is owed on. */
  accountCategory: Schema.OptionFromNullOr(Document.Text),
  /** What it comes to in the company's own currency, once it is issued. */
  base: Schema.OptionFromNullOr(Conversion.Conversion),
  /** What its credit notes come to, with the tax, once it has one that is issued. */
  credited: Schema.OptionFromNullOr(Money.Money),
  /** The day that all of it was paid, while it is: receivables tell it so. What its credit notes alone settle was not paid. */
  paidOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** When it was issued. */
  issued: Schema.OptionFromNullOr(Document.Mark),
  /** When it was voided. */
  voided: Schema.OptionFromNullOr(Voided),
  /** Extension fields, by namespace. */
  extensions: Extension.Extensions,
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/**
 * What an invoice's status is, given the rest of it.
 *
 * @example
 * ```ts
 * import { DateTime, Option } from "effect";
 * import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
 *
 * const issued = Option.some({ at: DateTime.makeUnsafe(0), by: "sam", reason: Option.none() });
 * console.log(Invoice.statusOf({ issued: Option.none(), voided: Option.none() })); // "draft"
 * console.log(Invoice.statusOf({ issued, voided: Option.none() })); // "issued"
 * ```
 */
export const statusOf = ({ issued, voided }: Pick<Invoice, "issued" | "voided">): Status => {
  if (Option.isSome(voided)) return "voided";
  return Option.isSome(issued) ? "issued" : "draft";
};

/** What a new invoice is given. */
export const CreateInput = Schema.Struct({
  /** The customer. */
  customerId: Party.PartyId,
  /** What is billed. */
  lines: Schema.optionalKey(Document.Lines),
  /** The currency: the customer's, or the company's, unless given. */
  currency: Schema.optionalKey(Currency.CurrencyCode),
  /** Whether the lines' amounts include the tax: not unless given. */
  isTaxInclusive: Schema.optionalKey(Schema.Boolean),
  /** The code of the payment terms: the customer's unless given. */
  paymentTerms: Schema.optionalKey(PaymentTerm.Code),
  /** The customer's own reference. */
  customerReference: Schema.optionalKey(Document.Text),
  /** A remark on the whole of it for the customer. */
  note: Schema.optionalKey(Document.Text),
  /** What asks for it, which no other invoice answers. Giving it takes the `raise` action too. */
  requestKey: Schema.optionalKey(Document.RequestKey),
  /** Extension fields, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What a new invoice is given. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a draft: a field left out stays as it is, and `None` unsets one. */
export const UpdateInput = Schema.Struct({
  /** What is billed, in place of all there was. */
  lines: Schema.optionalKey(Document.Lines),
  /** Whether the lines' amounts include the tax. */
  isTaxInclusive: Schema.optionalKey(Schema.Boolean),
  /** The code of the payment terms. */
  paymentTerms: Schema.optionalKey(Schema.OptionFromNullOr(PaymentTerm.Code)),
  /** The customer's own reference. */
  customerReference: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
  /** A remark on the whole of it for the customer. */
  note: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
  /** Extension fields to set, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What to change of a draft. */
export type UpdateInput = typeof UpdateInput.Type;

/** How to issue a draft. */
export const IssueInput = Schema.Struct({
  /** Its day: today, in the company's time zone, unless given. */
  date: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** How to issue a draft. */
export type IssueInput = typeof IssueInput.Type;

/** How to void an invoice. */
export const VoidInput = Schema.Struct({
  /** Why. */
  reason: Schema.optionalKey(Document.Text),
  /** The day it is taken back on: today unless given, and never before the invoice's own. */
  on: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** How to void an invoice. */
export type VoidInput = typeof VoidInput.Type;

/** What is known of an invoice's payment. */
export const PaidInput = Schema.Struct({
  /** The day that the customer had paid all of it, or none when they have not, or no longer. */
  paidOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
});

/** What is known of an invoice's payment. */
export type PaidInput = typeof PaidInput.Type;

/** Which invoices to find: those that meet every condition given. */
export interface InvoiceQuery extends Query.Query<Invoice> {
  /** They have one of these numbers. */
  readonly numbers?: ReadonlyArray<string>;
  /** A line bills a document with one of these ids. */
  readonly sourceIds?: ReadonlyArray<string>;
  /** They were raised for one of these requests. */
  readonly requestKeys?: ReadonlyArray<Document.RequestKey>;
}
