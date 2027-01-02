/**
 * Invoices and credit notes over JSON:API.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link handlers} for an example.
 *
 * @module
 */

import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as Printed from "../Document.js";
import * as JsonApi from "../JsonApi.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Internal from "./internal/api.js";
import * as CreditNote from "./CreditNote.js";
import { CreditNoteDocument as PrintedCreditNote } from "./CreditNoteDocument.js";
import type * as CreditNotes from "./CreditNotes.js";
import * as Document from "./Document.js";
import * as Invoice from "./Invoice.js";
import { InvoiceDocument as PrintedInvoice } from "./InvoiceDocument.js";
import type * as InvoiceDocuments from "./InvoiceDocuments.js";
import * as InvoicePostings from "./InvoicePostings.js";
import type * as Invoices from "./Invoices.js";

const equality = Filter.able(["eq", "in"]);
const range = Filter.able(["gt", "gte", "lt", "lte"]);

const { fields } = Invoice.Invoice;

const InvoiceResource = Resource.make("invoices", {
  id: Invoice.InvoiceId,
  attributes: {
    ...Struct.omit(fields, ["id", "audit"]),
    companyId: fields.companyId.pipe(equality),
    customerId: fields.customerId.pipe(equality),
    currency: fields.currency.pipe(equality),
    status: fields.status.pipe(equality),
    date: fields.date.pipe(range),
    dueOn: fields.dueOn.pipe(range),
  },
  meta: JsonApi.Meta,
});

const invoiceOf = (each: Invoice.Invoice) => ({
  type: "invoices" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

/** The answer of every command: one schema for them all keeps the OpenAPI document small. */
const InvoiceDocument = [
  MediaType.asJsonApi(InvoiceResource.document().annotate({ identifier: "InvoiceDocument" }), 200),
] as const;

const { version } = JsonApi.VersionPayload.fields.meta.fields;

/** What either list may be asked for besides its filters. */
const parameters = {
  archivedState: JsonApi.listParameters.archivedState,
  number: Schema.optionalKey(NumberSequence.DocumentNumber),
  sourceId: Schema.optionalKey(Schema.NonEmptyString),
  requestKey: Schema.optionalKey(Document.RequestKey),
};

const holdingOf = ({
  number,
  sourceId,
  requestKey,
}: {
  readonly number?: NumberSequence.DocumentNumber;
  readonly sourceId?: string;
  readonly requestKey?: Document.RequestKey;
}) => ({
  ...(number !== undefined && { numbers: [number] }),
  ...(sourceId !== undefined && { sourceIds: [sourceId] }),
  ...(requestKey !== undefined && { requestKeys: [requestKey] }),
});

const invoicesQuery = JsonApiQuery.schema(InvoiceResource, {
  filter: true,
  sort: ["date", "dueOn"],
  page: JsonApi.page,
  parameters,
});

const { fields: noteFields } = CreditNote.CreditNote;

const CreditNoteResource = Resource.make("credit-notes", {
  id: CreditNote.CreditNoteId,
  attributes: {
    ...Struct.omit(noteFields, ["id", "audit"]),
    companyId: noteFields.companyId.pipe(equality),
    customerId: noteFields.customerId.pipe(equality),
    invoiceId: noteFields.invoiceId.pipe(equality),
    currency: noteFields.currency.pipe(equality),
    status: noteFields.status.pipe(equality),
    date: noteFields.date.pipe(range),
  },
  meta: JsonApi.Meta,
});

const creditNoteOf = (each: CreditNote.CreditNote) => ({
  type: "credit-notes" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const CreditNoteDocument = [
  MediaType.asJsonApi(
    CreditNoteResource.document().annotate({ identifier: "CreditNoteDocument" }),
    200,
  ),
] as const;

const creditNotesQuery = JsonApiQuery.schema(CreditNoteResource, {
  filter: true,
  sort: ["date"],
  page: JsonApi.page,
  parameters,
});

/** What a command is refused with. */
const ruleErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

/** Every command and query of `Invoices` and `CreditNotes`. */
export const InvoiceGroup = Group.make("invoicing")
  .add(
    Endpoint.create(InvoiceResource, {
      identifier: "invoice.create",
      payload: JsonApi.createPayload("invoices", Invoice.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(InvoiceResource, { identifier: "invoice.get", error: JsonApi.NotFound }),
    Endpoint.get(InvoiceResource, {
      identifier: "invoice.posting",
      path: "/invoices/:id/posting",
      success: JsonApi.actionPayload(InvoicePostings.Posting.fields),
      error: JsonApi.NotFound,
    }),
    Endpoint.list(InvoiceResource, {
      identifier: "invoice.list",
      query: invoicesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(InvoiceResource, {
      identifier: "invoice.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("invoices"),
          id: Invoice.InvoiceId,
          attributes: Invoice.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: ruleErrors,
    }),
    Endpoint.action(InvoiceResource, "invoice.issue", {
      path: "/invoices/:id/issue",
      payload: JsonApi.actionPayload({ ...Invoice.IssueInput.fields, version }),
      success: InvoiceDocument,
      error: ruleErrors,
    }),
    Endpoint.action(InvoiceResource, "invoice.void", {
      path: "/invoices/:id/void",
      payload: JsonApi.actionPayload({ ...Invoice.VoidInput.fields, version }),
      success: InvoiceDocument,
      error: ruleErrors,
    }),
    Endpoint.action(InvoiceResource, "invoice.record-paid", {
      path: "/invoices/:id/record-paid",
      payload: JsonApi.actionPayload({ ...Invoice.PaidInput.fields, version }),
      success: InvoiceDocument,
      error: ruleErrors,
    }),
    Endpoint.action(InvoiceResource, "invoice.archive", {
      path: "/invoices/:id/archive",
      payload: JsonApi.VersionPayload,
      success: InvoiceDocument,
      error: ruleErrors,
    }),
    Endpoint.action(InvoiceResource, "invoice.restore", {
      path: "/invoices/:id/restore",
      payload: JsonApi.VersionPayload,
      success: InvoiceDocument,
      error: ruleErrors,
    }),
    Endpoint.create(CreditNoteResource, {
      identifier: "credit-note.create",
      payload: JsonApi.createPayload("credit-notes", CreditNote.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(CreditNoteResource, { identifier: "credit-note.get", error: JsonApi.NotFound }),
    Endpoint.get(CreditNoteResource, {
      identifier: "credit-note.posting",
      path: "/credit-notes/:id/posting",
      success: JsonApi.actionPayload(InvoicePostings.Posting.fields),
      error: JsonApi.NotFound,
    }),
    Endpoint.list(CreditNoteResource, {
      identifier: "credit-note.list",
      query: creditNotesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(CreditNoteResource, {
      identifier: "credit-note.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("credit-notes"),
          id: CreditNote.CreditNoteId,
          attributes: CreditNote.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: ruleErrors,
    }),
    Endpoint.action(CreditNoteResource, "credit-note.issue", {
      path: "/credit-notes/:id/issue",
      payload: JsonApi.actionPayload({ ...Invoice.IssueInput.fields, version }),
      success: CreditNoteDocument,
      error: ruleErrors,
    }),
    Endpoint.action(CreditNoteResource, "credit-note.void", {
      path: "/credit-notes/:id/void",
      payload: JsonApi.actionPayload({ ...Invoice.VoidInput.fields, version }),
      success: CreditNoteDocument,
      error: ruleErrors,
    }),
    Endpoint.action(CreditNoteResource, "credit-note.archive", {
      path: "/credit-notes/:id/archive",
      payload: JsonApi.VersionPayload,
      success: CreditNoteDocument,
      error: ruleErrors,
    }),
    Endpoint.action(CreditNoteResource, "credit-note.restore", {
      path: "/credit-notes/:id/restore",
      payload: JsonApi.VersionPayload,
      success: CreditNoteDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every query of `InvoiceDocuments`. */
export const InvoiceDocumentGroup = Group.make("invoice-documents")
  .add(
    Endpoint.action(InvoiceResource, "invoice.document", {
      path: "/invoices/:id/document",
      payload: JsonApi.actionPayload(Printed.WriteOptions.fields),
      success: JsonApi.actionPayload(PrintedInvoice.schema.fields),
      error: [JsonApi.NotFound, JsonApi.ValidationError],
    }),
    Endpoint.action(CreditNoteResource, "credit-note.document", {
      path: "/credit-notes/:id/document",
      payload: JsonApi.actionPayload(Printed.WriteOptions.fields),
      success: JsonApi.actionPayload(PrintedCreditNote.schema.fields),
      error: [JsonApi.NotFound, JsonApi.ValidationError],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const invoiceDocument = Effect.map((invoice: Invoice.Invoice) => Handlers.data(invoiceOf(invoice)));

const creditNoteDocument = Effect.map((creditNote: CreditNote.CreditNote) =>
  Handlers.data(creditNoteOf(creditNote)),
);

/**
 * The handlers of {@link InvoiceGroup}, over `Invoices` and `CreditNotes`. The host implements
 * the group in its own API with them.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as InvoicingHttpApi from "@thomasfosterau/effect-biz/invoicing/HttpApi";
 *
 * // The host's API: its other groups, then this one.
 * const HostApi = HttpApi.make("host").add(InvoicingHttpApi.InvoiceGroup);
 *
 * // Give it the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const InvoicesLive = HttpApiBuilder.group(HostApi, "invoicing", (handlers) =>
 *   handlers.handleAll(InvoicingHttpApi.handlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/invoices/{id}/issue"]?.post?.operationId); // "invoicing.invoice.issue"
 * ```
 */
export const handlers: JsonApi.HandlersOf<
  typeof InvoiceGroup,
  Invoices.Invoices | CreditNotes.CreditNotes | Api.CallerServices
> = {
  "invoice.create": ({ payload }) =>
    Internal.withInvoices((invoices) => invoices.create(payload.data.attributes)).pipe(
      invoiceDocument,
    ),
  "invoice.get": ({ params }) =>
    Internal.withInvoices((invoices) => invoices.get(params.id)).pipe(invoiceDocument),
  "invoice.posting": ({ params }) =>
    Effect.map(
      Internal.withInvoices((invoices) => invoices.posting(params.id)),
      (meta) => ({ meta }),
    ),
  "invoice.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListInvoices, query);
      const page = yield* Internal.findInvoices({
        ...request,
        holding: holdingOf(query),
      });

      return JsonApi.collectionOf(
        page,
        invoiceOf,
        "/invoices",
        JsonApiQuery.canonicalPairs(invoicesQuery)(query),
      );
    }),
  "invoice.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withInvoices((invoices) =>
        invoices.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(invoiceDocument),
  "invoice.issue": ({ params, payload: { meta } }) =>
    Internal.withInvoices((invoices) =>
      invoices.issue(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(invoiceDocument),
  "invoice.void": ({ params, payload: { meta } }) =>
    Internal.withInvoices((invoices) =>
      invoices.void(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(invoiceDocument),
  "invoice.record-paid": ({ params, payload: { meta } }) =>
    Internal.withInvoices((invoices) =>
      invoices.recordPaid(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(invoiceDocument),
  "invoice.archive": ({ params, payload: { meta } }) =>
    Internal.withInvoices((invoices) => invoices.archive(params.id, meta.version)).pipe(
      invoiceDocument,
    ),
  "invoice.restore": ({ params, payload: { meta } }) =>
    Internal.withInvoices((invoices) => invoices.restore(params.id, meta.version)).pipe(
      invoiceDocument,
    ),
  "credit-note.create": ({ payload }) =>
    Internal.withCreditNotes((creditNotes) => creditNotes.create(payload.data.attributes)).pipe(
      creditNoteDocument,
    ),
  "credit-note.get": ({ params }) =>
    Internal.withCreditNotes((creditNotes) => creditNotes.get(params.id)).pipe(creditNoteDocument),
  "credit-note.posting": ({ params }) =>
    Effect.map(
      Internal.withCreditNotes((creditNotes) => creditNotes.posting(params.id)),
      (meta) => ({ meta }),
    ),
  "credit-note.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListCreditNotes, query);
      const page = yield* Internal.findCreditNotes({
        ...request,
        holding: holdingOf(query),
      });

      return JsonApi.collectionOf(
        page,
        creditNoteOf,
        "/credit-notes",
        JsonApiQuery.canonicalPairs(creditNotesQuery)(query),
      );
    }),
  "credit-note.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withCreditNotes((creditNotes) =>
        creditNotes.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(creditNoteDocument),
  "credit-note.issue": ({ params, payload: { meta } }) =>
    Internal.withCreditNotes((creditNotes) =>
      creditNotes.issue(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(creditNoteDocument),
  "credit-note.void": ({ params, payload: { meta } }) =>
    Internal.withCreditNotes((creditNotes) =>
      creditNotes.void(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(creditNoteDocument),
  "credit-note.archive": ({ params, payload: { meta } }) =>
    Internal.withCreditNotes((creditNotes) => creditNotes.archive(params.id, meta.version)).pipe(
      creditNoteDocument,
    ),
  "credit-note.restore": ({ params, payload: { meta } }) =>
    Internal.withCreditNotes((creditNotes) => creditNotes.restore(params.id, meta.version)).pipe(
      creditNoteDocument,
    ),
};

/** The handlers of {@link InvoiceDocumentGroup}, over `InvoiceDocuments`. */
export const documentHandlers: JsonApi.HandlersOf<
  typeof InvoiceDocumentGroup,
  InvoiceDocuments.InvoiceDocuments | Api.CallerServices
> = {
  "invoice.document": ({ params, payload }) =>
    Effect.map(
      Internal.withInvoiceDocuments((documents) => documents.invoice(params.id, payload.meta)),
      (meta) => ({ meta }),
    ),
  "credit-note.document": ({ params, payload }) =>
    Effect.map(
      Internal.withInvoiceDocuments((documents) => documents.creditNote(params.id, payload.meta)),
      (meta) => ({ meta }),
    ),
};
