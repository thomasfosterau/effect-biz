/**
 * Sales over `effect/rpc`, a group for each service, so that a host serves
 * the parts it uses.
 *
 * See {@link layerQuotations} for an example.
 *
 * @module
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Api from "../Api.js";
import * as Audit from "../Audit.js";
import * as Printed from "../Document.js";
import * as Report from "../Report.js";
import * as SalesReports from "./SalesReports.js";
import * as Internal from "./internal/api.js";
import * as Invoicing from "./Invoicing.js";
import * as Line from "./Line.js";
import * as Quotation from "./Quotation.js";
import { QuotationDocument } from "./QuotationDocument.js";
import * as SalesOrder from "./SalesOrder.js";
import { SalesOrderDocument } from "./SalesOrderDocument.js";
import * as SalesOrders from "./SalesOrders.js";
import * as SalesReturn from "./SalesReturn.js";

const { QuotationId: quotationId } = Quotation;
const { SalesOrderId: orderId } = SalesOrder;
const { SalesReturnId: returnId } = SalesReturn;
const error = Api.Errors;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** Every command and query of `Quotations`. */
export const QuotationRpcs = RpcGroup.make(
  Rpc.make("quotation.create", {
    payload: Quotation.CreateInput,
    success: Quotation.Quotation,
    error,
  }),
  Rpc.make("quotation.get", {
    payload: { id: quotationId },
    success: Quotation.Quotation,
    error,
  }),
  Rpc.make("quotation.list", {
    payload: Internal.SearchQuotations,
    success: Api.page(Quotation.Quotation),
    error,
  }),
  Rpc.make("quotation.update", {
    payload: { id: quotationId, input: Quotation.UpdateInput, version },
    success: Quotation.Quotation,
    error,
  }),
  Rpc.make("quotation.add-line", {
    payload: { id: quotationId, input: Line.LineInput, version },
    success: Quotation.Quotation,
    error,
  }),
  Rpc.make("quotation.update-line", {
    payload: { id: quotationId, lineId: Line.LineId, input: Line.LineUpdate, version },
    success: Quotation.Quotation,
    error,
  }),
  Rpc.make("quotation.remove-line", {
    payload: { id: quotationId, lineId: Line.LineId, version },
    success: Quotation.Quotation,
    error,
  }),
  Rpc.make("quotation.reprice", {
    payload: { id: quotationId, version },
    success: Quotation.Quotation,
    error,
  }),
  Rpc.make("quotation.send", {
    payload: { id: quotationId, version },
    success: Quotation.Quotation,
    error,
  }),
  Rpc.make("quotation.accept", {
    payload: { id: quotationId, version },
    success: Quotation.Quotation,
    error,
  }),
  Rpc.make("quotation.decline", {
    payload: { id: quotationId, reason: Schema.optionalKey(Line.Text), version },
    success: Quotation.Quotation,
    error,
  }),
  Rpc.make("quotation.revise", {
    payload: { id: quotationId, version },
    success: Quotation.Quotation,
    error,
  }),
  Rpc.make("quotation.archive", {
    payload: { id: quotationId, version },
    success: Quotation.Quotation,
    error,
  }),
  Rpc.make("quotation.restore", {
    payload: { id: quotationId, version },
    success: Quotation.Quotation,
    error,
  }),
  Rpc.make("quotation.expire-due", { success: Schema.Array(quotationId), error }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("quotations.")
  .middleware(Api.RpcContext);

/** Every command and query of `SalesOrders`. */
export const OrderRpcs = RpcGroup.make(
  Rpc.make("sales-order.create", {
    payload: SalesOrder.CreateInput,
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.create-from-quotation", {
    payload: { quotationId, input: SalesOrder.FromQuotationInput, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.carry-over", {
    payload: SalesOrder.CarryOverInput,
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.get", {
    payload: { id: orderId },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.list", {
    payload: Internal.SearchOrders,
    success: Api.page(SalesOrder.SalesOrder),
    error,
  }),
  Rpc.make("sales-order.book", {
    payload: Internal.SearchOrders,
    success: Api.page(SalesOrders.BookEntry),
    error,
  }),
  Rpc.make("sales-order.update", {
    payload: { id: orderId, input: SalesOrder.UpdateInput, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.add-line", {
    payload: { id: orderId, input: Line.LineInput, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.update-line", {
    payload: { id: orderId, lineId: Line.LineId, input: Line.LineUpdate, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.remove-line", {
    payload: { id: orderId, lineId: Line.LineId, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.reprice", {
    payload: { id: orderId, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.confirm", {
    payload: { id: orderId, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.place-hold", {
    payload: { id: orderId, reason: Line.Text, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.release-hold", {
    payload: { id: orderId, holdId: SalesOrder.HoldId, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.amend", {
    payload: { id: orderId, input: SalesOrder.AmendInput, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.cancel", {
    payload: { id: orderId, input: SalesOrder.CancelInput, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.deliver", {
    payload: { id: orderId, lines: Schema.Array(SalesOrder.LineQuantity), version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.record-fulfilment", {
    payload: { id: orderId, movements: Schema.Array(SalesOrder.Movement), version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.close", {
    payload: { id: orderId, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.reopen", {
    payload: { id: orderId, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.record-payment", {
    payload: { id: orderId, status: SalesOrder.PaymentStatus, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.archive", {
    payload: { id: orderId, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.restore", {
    payload: { id: orderId, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("sales-orders.")
  .middleware(Api.RpcContext);

/** Every command and query of `Invoicing`. */
export const InvoicingRpcs = RpcGroup.make(
  Rpc.make("invoicing.invoiceable", {
    payload: { id: orderId },
    success: Schema.Array(SalesOrder.Charge),
    error,
  }),
  Rpc.make("invoicing.request", {
    payload: {
      id: orderId,
      lines: Schema.optionalKey(Schema.Array(SalesOrder.LineQuantity)),
      version,
    },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("invoicing.complete-milestone", {
    payload: { id: orderId, milestoneId: SalesOrder.MilestoneId, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("invoicing.record-invoiced", {
    payload: { id: orderId, requestId: SalesOrder.InvoiceRequestId, reference: Line.Text, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("invoicing.withdraw", {
    payload: { id: orderId, requestId: SalesOrder.InvoiceRequestId, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("invoicing.record-credited", {
    payload: { id: orderId, input: Invoicing.CreditInput, version },
    success: SalesOrder.SalesOrder,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("sales-invoicing.")
  .middleware(Api.RpcContext);

/** Every command and query of `SalesReturns`. */
export const ReturnRpcs = RpcGroup.make(
  Rpc.make("sales-return.request", {
    payload: SalesReturn.RequestInput,
    success: SalesReturn.SalesReturn,
    error,
  }),
  Rpc.make("sales-return.get", {
    payload: { id: returnId },
    success: SalesReturn.SalesReturn,
    error,
  }),
  Rpc.make("sales-return.list", {
    payload: Internal.ListReturns,
    success: Api.page(SalesReturn.SalesReturn),
    error,
  }),
  Rpc.make("sales-return.approve", {
    payload: { id: returnId, version },
    success: SalesReturn.SalesReturn,
    error,
  }),
  Rpc.make("sales-return.reject", {
    payload: { id: returnId, reason: Schema.optionalKey(Line.Text), version },
    success: SalesReturn.SalesReturn,
    error,
  }),
  Rpc.make("sales-return.receive", {
    payload: { id: returnId, input: SalesReturn.ReceiveInput, version },
    success: SalesReturn.SalesReturn,
    error,
  }),
  Rpc.make("sales-return.complete", {
    payload: { id: returnId, input: SalesReturn.CompleteInput, version },
    success: SalesReturn.SalesReturn,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("sales-returns.")
  .middleware(Api.RpcContext);

/** Every query of `SalesDocuments`. */
export const SalesDocumentRpcs = RpcGroup.make(
  Rpc.make("quotation.document", {
    payload: { id: quotationId, ...Printed.WriteOptions.fields },
    success: QuotationDocument.schema,
    error,
  }),
  Rpc.make("sales-order.document", {
    payload: { id: orderId, ...Printed.WriteOptions.fields },
    success: SalesOrderDocument.schema,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("sales-documents.")
  .middleware(Api.RpcContext);

/** Every query of `SalesReports`. */
export const ReportRpcs = RpcGroup.make(
  Rpc.make("bookings.query", {
    payload: Report.requestOf(SalesReports.Bookings),
    success: Api.page(Report.rowOf(SalesReports.Bookings)),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("sales-reports.")
  .middleware(Api.RpcContext);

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
export const layerQuotations = QuotationRpcs.toLayer({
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
export const layerOrders = OrderRpcs.toLayer({
  "sales-orders.sales-order.create": (input) =>
    Internal.withOrders((orders) => orders.create(input)),
  "sales-orders.sales-order.create-from-quotation": (payload) =>
    Internal.withOrders((orders) =>
      orders.createFromQuotation(payload.quotationId, payload.input, payload.version),
    ),
  "sales-orders.sales-order.carry-over": (input) =>
    Internal.withOrders((orders) => orders.carryOver(input)),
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
export const layerInvoicing = InvoicingRpcs.toLayer({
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
export const layerReturns = ReturnRpcs.toLayer({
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
export const layerDocuments = SalesDocumentRpcs.toLayer({
  "sales-documents.quotation.document": ({ id, ...options }) =>
    Internal.withSalesDocuments((documents) => documents.quotation(id, options)),
  "sales-documents.sales-order.document": ({ id, ...options }) =>
    Internal.withSalesDocuments((documents) => documents.order(id, options)),
});

/** The handlers of {@link ReportRpcs}, over `SalesReports`. */
export const layerReports = ReportRpcs.toLayer({
  "sales-reports.bookings.query": (request) =>
    Internal.withReports((reports) => reports.bookings(request)),
});
