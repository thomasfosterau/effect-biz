/**
 * Invoices over `effect/rpc`: the same commands and queries as over HTTP.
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
import * as Internal from "./internal/api.js";
import * as Invoice from "./Invoice.js";
import * as InvoicePostings from "./InvoicePostings.js";

const error = Api.Errors;

const success = Invoice.Invoice;

const id = Invoice.InvoiceId;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** Every command and query of `Invoices`. */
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
  Rpc.make("invoice.archive", { payload: { id, version }, success, error }),
  Rpc.make("invoice.restore", { payload: { id, version }, success, error }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("invoicing.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link InvoiceRpcs}, over `Invoices`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as InvoicingRpc from "@thomasfosterau/effect-biz/invoicing/Rpc";
 *
 * // Give it the service, a protocol, and an `Api.RequestContext` of your own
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
  "invoicing.invoice.archive": (payload) =>
    Internal.withInvoices((invoices) => invoices.archive(payload.id, payload.version)),
  "invoicing.invoice.restore": (payload) =>
    Internal.withInvoices((invoices) => invoices.restore(payload.id, payload.version)),
});
