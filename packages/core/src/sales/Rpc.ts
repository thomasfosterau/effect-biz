/**
 * Sales over `effect/rpc`, a group for each service, so that a host serves
 * the parts it uses.
 *
 * See {@link layerQuotations} for an example.
 *
 * @module
 */

import * as Internal from "./internal/api.js";
import * as Groups from "./internal/rpcGroups.js";

export {
  InvoicingRpcs,
  OrderRpcs,
  QuotationRpcs,
  ReportRpcs,
  ReturnRpcs,
  SalesDocumentRpcs,
} from "./internal/rpcGroups.js";

/**
 * The handlers of {@link QuotationRpcs}, over `Quotations`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as SalesRpc from "@thomasfosterau/effect-biz/sales/Rpc";
 *
 * // Give it the services, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(SalesRpc.QuotationRpcs).pipe(
 *   Layer.provide(SalesRpc.layerQuotations),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(SalesRpc.QuotationRpcs.requests.has("quotations.quotation.send")); // true
 * ```
 */
export const layerQuotations = Groups.QuotationRpcs.toLayer({
  "quotations.quotation.create": (input) =>
    Internal.withQuotations((quotations) => quotations.create(input)),
  "quotations.quotation.get": ({ id }) =>
    Internal.withQuotations((quotations) => quotations.get(id)),
  "quotations.quotation.list": Internal.findQuotations,
  "quotations.quotation.update": (payload) =>
    Internal.withQuotations((quotations) =>
      quotations.update(payload.id, payload.input, payload.version),
    ),
  "quotations.quotation.add-line": (payload) =>
    Internal.withQuotations((quotations) =>
      quotations.addLine(payload.id, payload.input, payload.version),
    ),
  "quotations.quotation.update-line": (payload) =>
    Internal.withQuotations((quotations) =>
      quotations.updateLine(payload.id, payload.lineId, payload.input, payload.version),
    ),
  "quotations.quotation.remove-line": (payload) =>
    Internal.withQuotations((quotations) =>
      quotations.removeLine(payload.id, payload.lineId, payload.version),
    ),
  "quotations.quotation.reprice": (payload) =>
    Internal.withQuotations((quotations) => quotations.reprice(payload.id, payload.version)),
  "quotations.quotation.send": (payload) =>
    Internal.withQuotations((quotations) => quotations.send(payload.id, payload.version)),
  "quotations.quotation.accept": (payload) =>
    Internal.withQuotations((quotations) => quotations.accept(payload.id, payload.version)),
  "quotations.quotation.decline": (payload) =>
    Internal.withQuotations((quotations) =>
      quotations.decline(payload.id, payload.reason, payload.version),
    ),
  "quotations.quotation.revise": (payload) =>
    Internal.withQuotations((quotations) => quotations.revise(payload.id, payload.version)),
  "quotations.quotation.archive": (payload) =>
    Internal.withQuotations((quotations) => quotations.archive(payload.id, payload.version)),
  "quotations.quotation.restore": (payload) =>
    Internal.withQuotations((quotations) => quotations.restore(payload.id, payload.version)),
  "quotations.quotation.expire-due": () => Internal.withQuotations(({ expireDue }) => expireDue),
});

/** The handlers of {@link OrderRpcs}, over `SalesOrders`. */
export const layerOrders = Groups.OrderRpcs.toLayer({
  "sales-orders.sales-order.create": (input) =>
    Internal.withOrders((orders) => orders.create(input)),
  "sales-orders.sales-order.create-from-quotation": (payload) =>
    Internal.withOrders((orders) =>
      orders.createFromQuotation(payload.quotationId, payload.input, payload.version),
    ),
  "sales-orders.sales-order.get": ({ id }) => Internal.withOrders((orders) => orders.get(id)),
  "sales-orders.sales-order.list": Internal.findOrders,
  "sales-orders.sales-order.book": Internal.findOrderBook,
  "sales-orders.sales-order.update": (payload) =>
    Internal.withOrders((orders) => orders.update(payload.id, payload.input, payload.version)),
  "sales-orders.sales-order.add-line": (payload) =>
    Internal.withOrders((orders) => orders.addLine(payload.id, payload.input, payload.version)),
  "sales-orders.sales-order.update-line": (payload) =>
    Internal.withOrders((orders) =>
      orders.updateLine(payload.id, payload.lineId, payload.input, payload.version),
    ),
  "sales-orders.sales-order.remove-line": (payload) =>
    Internal.withOrders((orders) => orders.removeLine(payload.id, payload.lineId, payload.version)),
  "sales-orders.sales-order.reprice": (payload) =>
    Internal.withOrders((orders) => orders.reprice(payload.id, payload.version)),
  "sales-orders.sales-order.confirm": (payload) =>
    Internal.withOrders((orders) => orders.confirm(payload.id, payload.version)),
  "sales-orders.sales-order.place-hold": (payload) =>
    Internal.withOrders((orders) => orders.placeHold(payload.id, payload.reason, payload.version)),
  "sales-orders.sales-order.release-hold": (payload) =>
    Internal.withOrders((orders) =>
      orders.releaseHold(payload.id, payload.holdId, payload.version),
    ),
  "sales-orders.sales-order.amend": (payload) =>
    Internal.withOrders((orders) => orders.amend(payload.id, payload.input, payload.version)),
  "sales-orders.sales-order.cancel": (payload) =>
    Internal.withOrders((orders) => orders.cancel(payload.id, payload.input, payload.version)),
  "sales-orders.sales-order.deliver": (payload) =>
    Internal.withOrders((orders) => orders.deliver(payload.id, payload.lines, payload.version)),
  "sales-orders.sales-order.record-fulfilment": (payload) =>
    Internal.withOrders((orders) =>
      orders.recordFulfilment(payload.id, payload.movements, payload.version),
    ),
  "sales-orders.sales-order.close": (payload) =>
    Internal.withOrders((orders) => orders.close(payload.id, payload.version)),
  "sales-orders.sales-order.reopen": (payload) =>
    Internal.withOrders((orders) => orders.reopen(payload.id, payload.version)),
  "sales-orders.sales-order.record-payment": (payload) =>
    Internal.withOrders((orders) =>
      orders.recordPayment(payload.id, payload.status, payload.version),
    ),
  "sales-orders.sales-order.archive": (payload) =>
    Internal.withOrders((orders) => orders.archive(payload.id, payload.version)),
  "sales-orders.sales-order.restore": (payload) =>
    Internal.withOrders((orders) => orders.restore(payload.id, payload.version)),
});

/** The handlers of {@link InvoicingRpcs}, over `Invoicing`. */
export const layerInvoicing = Groups.InvoicingRpcs.toLayer({
  "sales-invoicing.invoicing.invoiceable": ({ id }) =>
    Internal.withInvoicing((invoicing) => invoicing.invoiceable(id)),
  "sales-invoicing.invoicing.request": (payload) =>
    Internal.withInvoicing((invoicing) =>
      invoicing.request(payload.id, payload.lines, payload.version),
    ),
  "sales-invoicing.invoicing.complete-milestone": (payload) =>
    Internal.withInvoicing((invoicing) =>
      invoicing.completeMilestone(payload.id, payload.milestoneId, payload.version),
    ),
  "sales-invoicing.invoicing.record-invoiced": (payload) =>
    Internal.withInvoicing((invoicing) =>
      invoicing.recordInvoiced(payload.id, payload.requestId, payload.reference, payload.version),
    ),
  "sales-invoicing.invoicing.withdraw": (payload) =>
    Internal.withInvoicing((invoicing) =>
      invoicing.withdraw(payload.id, payload.requestId, payload.version),
    ),
  "sales-invoicing.invoicing.record-credited": (payload) =>
    Internal.withInvoicing((invoicing) =>
      invoicing.recordCredited(payload.id, payload.input, payload.version),
    ),
});

/** The handlers of {@link ReturnRpcs}, over `SalesReturns`. */
export const layerReturns = Groups.ReturnRpcs.toLayer({
  "sales-returns.sales-return.request": (input) =>
    Internal.withReturns((returns) => returns.request(input)),
  "sales-returns.sales-return.get": ({ id }) => Internal.withReturns((returns) => returns.get(id)),
  "sales-returns.sales-return.list": ({ query, page }) =>
    Internal.withReturns((returns) => returns.find(query, page)),
  "sales-returns.sales-return.approve": (payload) =>
    Internal.withReturns((returns) => returns.approve(payload.id, payload.version)),
  "sales-returns.sales-return.reject": (payload) =>
    Internal.withReturns((returns) => returns.reject(payload.id, payload.reason, payload.version)),
  "sales-returns.sales-return.receive": (payload) =>
    Internal.withReturns((returns) => returns.receive(payload.id, payload.input, payload.version)),
  "sales-returns.sales-return.complete": (payload) =>
    Internal.withReturns((returns) => returns.complete(payload.id, payload.input, payload.version)),
});

/** The handlers of {@link SalesDocumentRpcs}, over `SalesDocuments`. */
export const layerDocuments = Groups.SalesDocumentRpcs.toLayer({
  "sales-documents.quotation.document": ({ id, ...options }) =>
    Internal.withSalesDocuments((documents) => documents.quotation(id, options)),
  "sales-documents.sales-order.document": ({ id, ...options }) =>
    Internal.withSalesDocuments((documents) => documents.order(id, options)),
});

/** The handlers of {@link ReportRpcs}, over `SalesReports`. */
export const layerReports = Groups.ReportRpcs.toLayer({
  "sales-reports.bookings.query": (request) =>
    Internal.withReports((reports) => reports.bookings(request)),
});
