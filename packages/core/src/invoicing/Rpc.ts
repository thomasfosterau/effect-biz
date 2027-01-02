/**
 * Invoices and credit notes over `effect/rpc`: the same commands and queries as over HTTP.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Api from "../Api.js";
import * as Audit from "../Audit.js";
import * as Printed from "../Document.js";
import * as Internal from "./internal/api.js";
import * as CreditNote from "./CreditNote.js";
import { CreditNoteDocument } from "./CreditNoteDocument.js";
import * as Invoice from "./Invoice.js";
import { InvoiceDocument } from "./InvoiceDocument.js";
import * as InvoicePostings from "./InvoicePostings.js";

const error = Api.Errors;

const success = Invoice.Invoice;

const id = Invoice.InvoiceId;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** Every command and query of `Invoices` and `CreditNotes`. */
export const InvoiceRpcs = RpcGroup.make(
  Rpc.make("invoice.create", { payload: Invoice.CreateInput, success, error }),
  Rpc.make("invoice.get", { payload: { id }, success, error }),
  Rpc.make("invoice.posting", { payload: { id }, success: InvoicePostings.Posting, error }),
  Rpc.make("invoice.list", {
    payload: Internal.SearchInvoices,
    success: Api.page(success),
    error,
  }),
  Rpc.make("invoice.update", {
    payload: { id, input: Invoice.UpdateInput, version },
    success,
    error,
  }),
  Rpc.make("invoice.issue", {
    payload: { id, input: Invoice.IssueInput, version },
    success,
    error,
  }),
  Rpc.make("invoice.void", { payload: { id, input: Invoice.VoidInput, version }, success, error }),
  Rpc.make("invoice.record-paid", {
    payload: { id, input: Invoice.PaidInput, version },
    success,
    error,
  }),
  Rpc.make("invoice.archive", { payload: { id, version }, success, error }),
  Rpc.make("invoice.restore", { payload: { id, version }, success, error }),
  Rpc.make("credit-note.create", {
    payload: CreditNote.CreateInput,
    success: CreditNote.CreditNote,
    error,
  }),
  Rpc.make("credit-note.get", {
    payload: { id: CreditNote.CreditNoteId },
    success: CreditNote.CreditNote,
    error,
  }),
  Rpc.make("credit-note.posting", {
    payload: { id: CreditNote.CreditNoteId },
    success: InvoicePostings.Posting,
    error,
  }),
  Rpc.make("credit-note.list", {
    payload: Internal.SearchCreditNotes,
    success: Api.page(CreditNote.CreditNote),
    error,
  }),
  Rpc.make("credit-note.update", {
    payload: { id: CreditNote.CreditNoteId, input: CreditNote.UpdateInput, version },
    success: CreditNote.CreditNote,
    error,
  }),
  Rpc.make("credit-note.issue", {
    payload: { id: CreditNote.CreditNoteId, input: Invoice.IssueInput, version },
    success: CreditNote.CreditNote,
    error,
  }),
  Rpc.make("credit-note.void", {
    payload: { id: CreditNote.CreditNoteId, input: Invoice.VoidInput, version },
    success: CreditNote.CreditNote,
    error,
  }),
  Rpc.make("credit-note.archive", {
    payload: { id: CreditNote.CreditNoteId, version },
    success: CreditNote.CreditNote,
    error,
  }),
  Rpc.make("credit-note.restore", {
    payload: { id: CreditNote.CreditNoteId, version },
    success: CreditNote.CreditNote,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("invoicing.")
  .middleware(Api.RpcContext);

/** Every query of `InvoiceDocuments`. */
export const InvoiceDocumentRpcs = RpcGroup.make(
  Rpc.make("invoice.document", {
    payload: { id, ...Printed.WriteOptions.fields },
    success: InvoiceDocument.schema,
    error,
  }),
  Rpc.make("credit-note.document", {
    payload: { id: CreditNote.CreditNoteId, ...Printed.WriteOptions.fields },
    success: CreditNoteDocument.schema,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("invoice-documents.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link InvoiceRpcs}, over `Invoices` and `CreditNotes`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as InvoicingRpc from "@thomasfosterau/effect-biz/invoicing/Rpc";
 *
 * // Give it the services, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(InvoicingRpc.InvoiceRpcs).pipe(
 *   Layer.provide(InvoicingRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(InvoicingRpc.InvoiceRpcs.requests.has("invoicing.invoice.issue")); // true
 * ```
 */
export const layer = InvoiceRpcs.toLayer({
  "invoicing.invoice.create": (input) =>
    Internal.withInvoices((invoices) => invoices.create(input)),
  "invoicing.invoice.get": (payload) =>
    Internal.withInvoices((invoices) => invoices.get(payload.id)),
  "invoicing.invoice.posting": (payload) =>
    Internal.withInvoices((invoices) => invoices.posting(payload.id)),
  "invoicing.invoice.list": Internal.findInvoices,
  "invoicing.invoice.update": (payload) =>
    Internal.withInvoices((invoices) =>
      invoices.update(payload.id, payload.input, payload.version),
    ),
  "invoicing.invoice.issue": (payload) =>
    Internal.withInvoices((invoices) => invoices.issue(payload.id, payload.input, payload.version)),
  "invoicing.invoice.void": (payload) =>
    Internal.withInvoices((invoices) => invoices.void(payload.id, payload.input, payload.version)),
  "invoicing.invoice.record-paid": (payload) =>
    Internal.withInvoices((invoices) =>
      invoices.recordPaid(payload.id, payload.input, payload.version),
    ),
  "invoicing.invoice.archive": (payload) =>
    Internal.withInvoices((invoices) => invoices.archive(payload.id, payload.version)),
  "invoicing.invoice.restore": (payload) =>
    Internal.withInvoices((invoices) => invoices.restore(payload.id, payload.version)),
  "invoicing.credit-note.create": (input) =>
    Internal.withCreditNotes((creditNotes) => creditNotes.create(input)),
  "invoicing.credit-note.get": (payload) =>
    Internal.withCreditNotes((creditNotes) => creditNotes.get(payload.id)),
  "invoicing.credit-note.posting": (payload) =>
    Internal.withCreditNotes((creditNotes) => creditNotes.posting(payload.id)),
  "invoicing.credit-note.list": Internal.findCreditNotes,
  "invoicing.credit-note.update": (payload) =>
    Internal.withCreditNotes((creditNotes) =>
      creditNotes.update(payload.id, payload.input, payload.version),
    ),
  "invoicing.credit-note.issue": (payload) =>
    Internal.withCreditNotes((creditNotes) =>
      creditNotes.issue(payload.id, payload.input, payload.version),
    ),
  "invoicing.credit-note.void": (payload) =>
    Internal.withCreditNotes((creditNotes) =>
      creditNotes.void(payload.id, payload.input, payload.version),
    ),
  "invoicing.credit-note.archive": (payload) =>
    Internal.withCreditNotes((creditNotes) => creditNotes.archive(payload.id, payload.version)),
  "invoicing.credit-note.restore": (payload) =>
    Internal.withCreditNotes((creditNotes) => creditNotes.restore(payload.id, payload.version)),
});

/** The handlers of {@link InvoiceDocumentRpcs}, over `InvoiceDocuments`. */
export const layerDocuments = InvoiceDocumentRpcs.toLayer({
  "invoice-documents.invoice.document": ({ id: invoiceId, ...options }) =>
    Internal.withInvoiceDocuments((documents) => documents.invoice(invoiceId, options)),
  "invoice-documents.credit-note.document": ({ id: creditNoteId, ...options }) =>
    Internal.withInvoiceDocuments((documents) => documents.creditNote(creditNoteId, options)),
});
