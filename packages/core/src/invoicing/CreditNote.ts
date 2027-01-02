/**
 * A credit note: what a company takes off an invoice that it issued, with the
 * tax on it.
 *
 * It lives as an {@link Invoice} does: a `draft` until it is `issued`, which
 * may then be `voided`. Each is for one invoice, at that invoice's tax rates
 * and exchange rate, and together they never come to more than it.
 *
 * See {@link LineInput} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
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
import type * as Query from "../Query.js";
import * as Calculation from "../tax/Calculation.js";
import * as Conversion from "../tax/Conversion.js";
import * as Tenancy from "../Tenancy.js";
import * as Document from "./Document.js";
import * as Invoice from "./Invoice.js";

/** The entity kind of a credit note in events, errors and policies. */
export const ENTITY = "CreditNote";

/** The kind of document that a company's `NumberSequence` numbers credit notes by. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("invoicing.credit-note");

/** The id of a credit note. */
export const CreditNoteId = Id.make("CreditNoteId");

/** The id of a credit note. */
export type CreditNoteId = typeof CreditNoteId.Type;

/** A credit note. */
export class CreditNote extends Schema.Class<CreditNote, { readonly brand: unique symbol }>(
  "@effect-biz/invoicing/CreditNote/CreditNote",
)({
  /** Its id. */
  id: CreditNoteId,
  /** The company that credits. */
  companyId: Tenancy.CompanyId,
  /** Its number, once it is issued. */
  number: Schema.OptionFromNullOr(NumberSequence.DocumentNumber),
  /** Where it is in its life. */
  status: Invoice.Status,
  /** What asked for it, where a module raised it for another. */
  requestKey: Schema.OptionFromNullOr(Document.RequestKey),
  /** The invoice it is for. */
  invoiceId: Invoice.InvoiceId,
  /** That invoice's number. */
  invoiceNumber: NumberSequence.DocumentNumber,
  /** The customer. */
  customerId: Party.PartyId,
  /** The customer, as they were when the invoice was issued. */
  billTo: PartySnapshot.PartySnapshot,
  /** The company, as it was when the credit note was issued. */
  issuer: Schema.OptionFromNullOr(Document.Issuer),
  /** Why it is given. */
  reason: Schema.OptionFromNullOr(Document.Text),
  /** A remark on the whole of it for the customer. */
  note: Schema.OptionFromNullOr(Document.Text),
  /** The currency, which is the invoice's. */
  currency: Currency.CurrencyCode,
  /** Whether the lines' amounts include the tax, as the invoice's do. */
  isTaxInclusive: Schema.Boolean,
  /** Its day. A draft's is the day it was last worked out on. */
  date: CalendarDate.CalendarDate,
  /** What is credited: each has the id of the invoice's line that it is for. */
  lines: Schema.Array(Document.Line),
  /** The tax that is credited. */
  tax: Calculation.Calculation,
  /** What the customer no longer owes, with the tax. */
  total: Money.Money,
  /** What the customer is in the company's accounts, which says what account it is owed on, as the invoice has it. */
  accountCategory: Schema.OptionFromNullOr(Document.Text),
  /** What it comes to in the company's own currency, at the invoice's rate. */
  base: Conversion.Conversion,
  /** When it was issued. */
  issued: Schema.OptionFromNullOr(Document.Mark),
  /** When it was voided. */
  voided: Schema.OptionFromNullOr(Invoice.Voided),
  /** Extension fields, by namespace. */
  extensions: Extension.Extensions,
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/**
 * How much of an invoice's line to credit: a `quantity` of it, which is
 * credited in proportion, or an `amount`. It is all that is left of the line
 * unless either is given.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as CreditNote from "@thomasfosterau/effect-biz/invoicing/CreditNote";
 *
 * const isLine = Schema.is(Schema.toEncoded(CreditNote.LineInput));
 * const lineId = "0190a6e4-1c2d-7abc-8def-000000000001";
 * console.log(isLine({ lineId }), isLine({ lineId, quantity: { amount: "2", unit: "EA" } })); // true true
 * ```
 */
export const LineInput = Schema.Struct({
  /** The invoice's line. */
  lineId: Document.LineId,
  /** How much of its quantity. */
  quantity: Schema.optionalKey(Document.PositiveQuantity),
  /** What is credited, in place of the quantity's part: with the tax or without, as the invoice's amounts are. */
  amount: Schema.optionalKey(Document.Price),
  /** What it is: the line's own description unless given. */
  description: Schema.optionalKey(Document.Text),
});

/** How much of an invoice's line to credit. */
export type LineInput = typeof LineInput.Type;

/** What to credit: no line of the invoice more than once. */
export const Lines = Schema.Array(LineInput).check(
  Schema.isMaxLength(Document.maxLines),
  Schema.makeFilter(
    (lines: ReadonlyArray<LineInput>) =>
      Array.dedupe(Array.map(lines, ({ lineId }) => lineId)).length === lines.length,
    {
      identifier: "CreditedLines",
      title: "Credited lines",
      description: "Lines of an invoice, each at most once",
      expected: "lines of an invoice, each at most once",
    },
  ),
);

/** What to credit. */
export type Lines = typeof Lines.Type;

/** What a new credit note is given. */
export const CreateInput = Schema.Struct({
  /** The invoice it is for. */
  invoiceId: Invoice.InvoiceId,
  /** What is credited: all that is left of the invoice unless given. */
  lines: Schema.optionalKey(Lines),
  /** Why it is given. */
  reason: Schema.optionalKey(Document.Text),
  /** A remark on the whole of it for the customer. */
  note: Schema.optionalKey(Document.Text),
  /** What asks for it, which no other credit note answers. Giving it takes the `raise` action too. */
  requestKey: Schema.optionalKey(Document.RequestKey),
  /** Extension fields, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What a new credit note is given. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a draft: a field left out stays as it is, and `None` unsets one. */
export const UpdateInput = Schema.Struct({
  /** What is credited, in place of all there was. */
  lines: Schema.optionalKey(Lines),
  /** Why it is given. */
  reason: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
  /** A remark on the whole of it for the customer. */
  note: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
  /** Extension fields to set, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What to change of a draft. */
export type UpdateInput = typeof UpdateInput.Type;

/** Which credit notes to find: those that meet every condition given. */
export interface CreditNoteQuery extends Query.Query<CreditNote> {
  /** They have one of these numbers. */
  readonly numbers?: ReadonlyArray<string>;
  /** A line credits what a document with one of these ids was billed for. */
  readonly sourceIds?: ReadonlyArray<string>;
  /** They were raised for one of these requests. */
  readonly requestKeys?: ReadonlyArray<Document.RequestKey>;
}
