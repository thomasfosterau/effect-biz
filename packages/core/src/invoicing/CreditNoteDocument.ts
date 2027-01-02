/**
 * What a credit note prints for its customer: what an invoice does, with the
 * invoice that it is for and why it is given.
 *
 * `./InvoiceDocuments` reads the credit note and writes it. See
 * {@link CreditNoteDocument} for an example.
 *
 * @module
 */

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Printed from "../Document.js";
import { fieldsOf } from "../internal/copying.js";
import * as NumberSequence from "../NumberSequence.js";
import * as CreditNote from "./CreditNote.js";
import * as Document from "./Document.js";
import * as InvoiceDocument from "./InvoiceDocument.js";

/**
 * The printed credit note: its type, its data and its labels.
 *
 * @example
 * ```ts
 * import * as CreditNoteDocument from "@thomasfosterau/effect-biz/invoicing/CreditNoteDocument";
 *
 * const { type, labels } = CreditNoteDocument.CreditNoteDocument;
 * console.log(type, labels.invoiceNumber); // credit-note For invoice
 * ```
 */
export const CreditNoteDocument = Printed.define("credit-note", {
  fields: {
    ...InvoiceDocument.sharedFields,
    /** The number of the invoice it is for. */
    invoiceNumber: NumberSequence.DocumentNumber,
    /** Why it is given. */
    reason: Schema.OptionFromNullOr(Document.Text),
  },
  labels: {
    ...InvoiceDocument.sharedLabels,
    title: "Credit note",
    customer: "Credit to",
    invoiceNumber: "For invoice",
    reason: "Reason",
    total: "Total credited",
  },
});

/** The data of a printed credit note. */
export type CreditNoteDocument = typeof CreditNoteDocument.schema.Type;

/** What a credit note prints. */
export const of = (note: CreditNote.CreditNote, write: Printed.Writer): CreditNoteDocument => ({
  ...write.head(CreditNoteDocument, {
    source: {
      entityKind: CreditNote.ENTITY,
      entityId: note.id,
      version: note.audit.version,
    },
    number: note.number,
    notice: InvoiceDocument.noticeOf(note.status),
    recipient: Option.some(note.billTo),
    ...InvoiceDocument.issuerOf(note.issuer),
  }),
  ...InvoiceDocument.sharedOf(
    { ...fieldsOf(note), tax: Option.some(note.tax), base: Option.some(note.base) },
    write,
  ),
  invoiceNumber: note.invoiceNumber,
  reason: note.reason,
});
