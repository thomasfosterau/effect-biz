/**
 * Invoices over JSON:API.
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
import * as JsonApi from "../JsonApi.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Internal from "./internal/api.js";
import * as Invoice from "./Invoice.js";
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

const invoicesQuery = JsonApiQuery.schema(InvoiceResource, {
  filter: true,
  sort: ["date", "dueOn"],
  page: JsonApi.page,
  parameters: {
    archivedState: JsonApi.listParameters.archivedState,
    number: Schema.optionalKey(NumberSequence.DocumentNumber),
    sourceId: Schema.optionalKey(Schema.NonEmptyString),
  },
});

/** What a command is refused with. */
const ruleErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

/** Every command and query of `Invoices`. */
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
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const invoiceDocument = Effect.map((invoice: Invoice.Invoice) => Handlers.data(invoiceOf(invoice)));

/**
 * The handlers of {@link InvoiceGroup}, over `Invoices`. The host implements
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
 * // Give it the service with `HttpRouter.provideRequest`, and `JsonApi.layer`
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
  Invoices.Invoices | Api.CallerServices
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
      const { number, sourceId } = query;
      const request = yield* JsonApi.toListRequest(Internal.ListInvoices, query);
      const page = yield* Internal.findInvoices({
        ...request,
        holding: {
          ...(number !== undefined && { numbers: [number] }),
          ...(sourceId !== undefined && { sourceIds: [sourceId] }),
        },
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
  "invoice.archive": ({ params, payload: { meta } }) =>
    Internal.withInvoices((invoices) => invoices.archive(params.id, meta.version)).pipe(
      invoiceDocument,
    ),
  "invoice.restore": ({ params, payload: { meta } }) =>
    Internal.withInvoices((invoices) => invoices.restore(params.id, meta.version)).pipe(
      invoiceDocument,
    ),
};
