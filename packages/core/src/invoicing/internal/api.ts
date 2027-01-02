/**
 * What the HTTP and RPC surfaces share: the request of the list, and each call
 * of the service as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as NumberSequence from "../../NumberSequence.js";
import * as CreditNote from "../CreditNote.js";
import * as CreditNotes from "../CreditNotes.js";
import * as Document from "../Document.js";
import * as Invoice from "../Invoice.js";
import * as InvoiceDocuments from "../InvoiceDocuments.js";
import * as Invoices from "../Invoices.js";

const { fields } = Invoice.Invoice;

/** What a list of invoices may be filtered and sorted by. */
export const ListInvoices = Api.listRequest({
  filter: {
    companyId: fields.companyId,
    customerId: fields.customerId,
    currency: fields.currency,
    status: fields.status,
  },
  range: { date: fields.date, dueOn: fields.dueOn },
  sort: ["date", "dueOn"],
});

const holding = Schema.optionalKey(
  Schema.Struct({
    numbers: Schema.optionalKey(Schema.Array(NumberSequence.DocumentNumber)),
    sourceIds: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
    requestKeys: Schema.optionalKey(Schema.Array(Document.RequestKey)),
  }),
);

/** A list of invoices, with every condition a caller can write down. */
export const SearchInvoices = Schema.Struct({ ...ListInvoices.fields, holding });

/** A list of invoices, as asked for. */
export type SearchInvoices = typeof SearchInvoices.Type;

/** Runs a call of the invoice service as the caller. */
export const withInvoices = <A, E extends BizError.BizError, R>(
  call: (invoices: Invoices.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Invoices.Invoices.use(call));

/** Runs a call of the service that prints invoices and credit notes as the caller. */
export const withInvoiceDocuments = <A, E extends BizError.BizError, R>(
  call: (documents: InvoiceDocuments.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(InvoiceDocuments.InvoiceDocuments.use(call));

/** Runs a list of invoices. */
export const findInvoices = ({ query, page, holding: held }: SearchInvoices) =>
  withInvoices((invoices) => invoices.find({ ...query, ...held }, page));

/** What a list of credit notes may be filtered and sorted by. */
export const ListCreditNotes = Api.listRequest({
  filter: {
    companyId: CreditNote.CreditNote.fields.companyId,
    customerId: CreditNote.CreditNote.fields.customerId,
    invoiceId: CreditNote.CreditNote.fields.invoiceId,
    currency: CreditNote.CreditNote.fields.currency,
    status: CreditNote.CreditNote.fields.status,
  },
  range: { date: CreditNote.CreditNote.fields.date },
  sort: ["date"],
});

/** A list of credit notes, with every condition a caller can write down. */
export const SearchCreditNotes = Schema.Struct({ ...ListCreditNotes.fields, holding });

/** A list of credit notes, as asked for. */
export type SearchCreditNotes = typeof SearchCreditNotes.Type;

/** Runs a call of the credit note service as the caller. */
export const withCreditNotes = <A, E extends BizError.BizError, R>(
  call: (creditNotes: CreditNotes.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(CreditNotes.CreditNotes.use(call));

/** Runs a list of credit notes. */
export const findCreditNotes = ({ query, page, holding: held }: SearchCreditNotes) =>
  withCreditNotes((creditNotes) => creditNotes.find({ ...query, ...held }, page));
