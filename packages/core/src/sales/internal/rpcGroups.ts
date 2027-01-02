/**
 * Sales' RPC groups, without their handlers: what a client shares
 * with the host.
 * A browser loads it, so nothing here may need a service.
 *
 * @internal
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Api from "../../Api.js";
import * as Audit from "../../Audit.js";
import * as Printed from "../../Document.js";
import * as Report from "../../Report.js";
import { Bookings } from "../Bookings.js";
import * as Line from "../Line.js";
import * as Quotation from "../Quotation.js";
import { QuotationDocument } from "../QuotationDocument.js";
import * as SalesOrder from "../SalesOrder.js";
import { SalesOrderDocument } from "../SalesOrderDocument.js";
import * as SalesReturn from "../SalesReturn.js";
import * as Requests from "./requests.js";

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
    payload: Requests.SearchQuotations,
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
  Rpc.make("sales-order.get", {
    payload: { id: orderId },
    success: SalesOrder.SalesOrder,
    error,
  }),
  Rpc.make("sales-order.list", {
    payload: Requests.SearchOrders,
    success: Api.page(SalesOrder.SalesOrder),
    error,
  }),
  Rpc.make("sales-order.book", {
    payload: Requests.SearchOrders,
    success: Api.page(SalesOrder.BookEntry),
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
    payload: { id: orderId, input: SalesOrder.CreditInput, version },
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
    payload: Requests.ListReturns,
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
    payload: Report.requestOf(Bookings),
    success: Api.page(Report.rowOf(Bookings)),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("sales-reports.")
  .middleware(Api.RpcContext);

/** Every RPC of sales in one group, for a client of all of it. */
export const SalesRpcs: RpcGroup.RpcGroup<
  | RpcGroup.Rpcs<typeof InvoicingRpcs>
  | RpcGroup.Rpcs<typeof OrderRpcs>
  | RpcGroup.Rpcs<typeof QuotationRpcs>
  | RpcGroup.Rpcs<typeof ReportRpcs>
  | RpcGroup.Rpcs<typeof ReturnRpcs>
  | RpcGroup.Rpcs<typeof SalesDocumentRpcs>
> = QuotationRpcs.merge(OrderRpcs, InvoicingRpcs, ReturnRpcs, ReportRpcs, SalesDocumentRpcs);
