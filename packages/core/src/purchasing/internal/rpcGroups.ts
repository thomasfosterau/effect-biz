/**
 * Purchasing's RPC groups, without their handlers: what a client shares
 * with the host. A browser loads it, so nothing here may need a service.
 *
 * @internal
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Api from "../../Api.js";
import * as Audit from "../../Audit.js";
import * as Printed from "../../Document.js";
import * as Document from "../Document.js";
import * as MatchData from "../MatchData.js";
import * as PurchaseOrder from "../PurchaseOrder.js";
import { PurchaseOrderDocument } from "../PurchaseOrderDocument.js";
import * as PurchaseRequisition from "../PurchaseRequisition.js";
import * as PurchaseReturn from "../PurchaseReturn.js";
import * as RequestForQuotation from "../RequestForQuotation.js";
import * as Suggestion from "../Suggestion.js";
import * as Requests from "./requests.js";

const { PurchaseRequisitionId, RequestForQuotationId, PurchaseOrderId, PurchaseReturnId } =
  Document;
const error = Api.Errors;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** Every command and query of `PurchaseRequisitions`. */
export const RequisitionRpcs = RpcGroup.make(
  Rpc.make("purchase-requisition.create", {
    payload: PurchaseRequisition.CreateInput,
    success: PurchaseRequisition.PurchaseRequisition,
    error,
  }),
  Rpc.make("purchase-requisition.get", {
    payload: { id: PurchaseRequisitionId },
    success: PurchaseRequisition.PurchaseRequisition,
    error,
  }),
  Rpc.make("purchase-requisition.list", {
    payload: Requests.SearchRequisitions,
    success: Api.page(PurchaseRequisition.PurchaseRequisition),
    error,
  }),
  Rpc.make("purchase-requisition.update", {
    payload: { id: PurchaseRequisitionId, input: PurchaseRequisition.UpdateInput, version },
    success: PurchaseRequisition.PurchaseRequisition,
    error,
  }),
  Rpc.make("purchase-requisition.add-line", {
    payload: { id: PurchaseRequisitionId, input: PurchaseRequisition.LineInput, version },
    success: PurchaseRequisition.PurchaseRequisition,
    error,
  }),
  Rpc.make("purchase-requisition.update-line", {
    payload: {
      id: PurchaseRequisitionId,
      lineId: PurchaseRequisition.LineId,
      input: PurchaseRequisition.LineUpdate,
      version,
    },
    success: PurchaseRequisition.PurchaseRequisition,
    error,
  }),
  Rpc.make("purchase-requisition.remove-line", {
    payload: { id: PurchaseRequisitionId, lineId: PurchaseRequisition.LineId, version },
    success: PurchaseRequisition.PurchaseRequisition,
    error,
  }),
  Rpc.make("purchase-requisition.submit", {
    payload: { id: PurchaseRequisitionId, comment: Schema.optionalKey(Document.Text), version },
    success: PurchaseRequisition.PurchaseRequisition,
    error,
  }),
  Rpc.make("purchase-requisition.revise", {
    payload: { id: PurchaseRequisitionId, version },
    success: PurchaseRequisition.PurchaseRequisition,
    error,
  }),
  Rpc.make("purchase-requisition.close", {
    payload: { id: PurchaseRequisitionId, reason: Schema.optionalKey(Document.Text), version },
    success: PurchaseRequisition.PurchaseRequisition,
    error,
  }),
  Rpc.make("purchase-requisition.archive", {
    payload: { id: PurchaseRequisitionId, version },
    success: PurchaseRequisition.PurchaseRequisition,
    error,
  }),
  Rpc.make("purchase-requisition.restore", {
    payload: { id: PurchaseRequisitionId, version },
    success: PurchaseRequisition.PurchaseRequisition,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("purchase-requisitions.")
  .middleware(Api.RpcContext);

/** Every command and query of `RequestsForQuotation`. */
export const RequestRpcs = RpcGroup.make(
  Rpc.make("request-for-quotation.create", {
    payload: RequestForQuotation.CreateInput,
    success: RequestForQuotation.RequestForQuotation,
    error,
  }),
  Rpc.make("request-for-quotation.get", {
    payload: { id: RequestForQuotationId },
    success: RequestForQuotation.RequestForQuotation,
    error,
  }),
  Rpc.make("request-for-quotation.list", {
    payload: Requests.SearchRequests,
    success: Api.page(RequestForQuotation.RequestForQuotation),
    error,
  }),
  Rpc.make("request-for-quotation.update", {
    payload: { id: RequestForQuotationId, input: RequestForQuotation.UpdateInput, version },
    success: RequestForQuotation.RequestForQuotation,
    error,
  }),
  Rpc.make("request-for-quotation.add-line", {
    payload: { id: RequestForQuotationId, input: RequestForQuotation.LineInput, version },
    success: RequestForQuotation.RequestForQuotation,
    error,
  }),
  Rpc.make("request-for-quotation.remove-line", {
    payload: { id: RequestForQuotationId, lineId: RequestForQuotation.LineId, version },
    success: RequestForQuotation.RequestForQuotation,
    error,
  }),
  Rpc.make("request-for-quotation.send", {
    payload: { id: RequestForQuotationId, version },
    success: RequestForQuotation.RequestForQuotation,
    error,
  }),
  Rpc.make("request-for-quotation.quote", {
    payload: { id: RequestForQuotationId, input: RequestForQuotation.QuoteInput, version },
    success: RequestForQuotation.RequestForQuotation,
    error,
  }),
  Rpc.make("request-for-quotation.compare", {
    payload: { id: RequestForQuotationId },
    success: Schema.Array(RequestForQuotation.Comparison),
    error,
  }),
  Rpc.make("request-for-quotation.award", {
    payload: { id: RequestForQuotationId, input: RequestForQuotation.AwardInput },
    success: Schema.Array(PurchaseOrder.PurchaseOrder),
    error,
  }),
  Rpc.make("request-for-quotation.close", {
    payload: { id: RequestForQuotationId, reason: Schema.optionalKey(Document.Text), version },
    success: RequestForQuotation.RequestForQuotation,
    error,
  }),
  Rpc.make("request-for-quotation.archive", {
    payload: { id: RequestForQuotationId, version },
    success: RequestForQuotation.RequestForQuotation,
    error,
  }),
  Rpc.make("request-for-quotation.restore", {
    payload: { id: RequestForQuotationId, version },
    success: RequestForQuotation.RequestForQuotation,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("requests-for-quotation.")
  .middleware(Api.RpcContext);

/** Every command and query of `PurchaseOrders`. */
export const OrderRpcs = RpcGroup.make(
  Rpc.make("purchase-order.create", {
    payload: PurchaseOrder.CreateInput,
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("purchase-order.create-from-requisition", {
    payload: {
      requisitionId: PurchaseRequisitionId,
      input: PurchaseOrder.FromRequisitionInput,
    },
    success: Schema.Array(PurchaseOrder.PurchaseOrder),
    error,
  }),
  Rpc.make("purchase-order.get", {
    payload: { id: PurchaseOrderId },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("purchase-order.list", {
    payload: Requests.SearchOrders,
    success: Api.page(PurchaseOrder.PurchaseOrder),
    error,
  }),
  Rpc.make("purchase-order.update", {
    payload: { id: PurchaseOrderId, input: PurchaseOrder.UpdateInput, version },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("purchase-order.add-line", {
    payload: { id: PurchaseOrderId, input: PurchaseOrder.LineInput, version },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("purchase-order.update-line", {
    payload: {
      id: PurchaseOrderId,
      lineId: PurchaseOrder.LineId,
      input: PurchaseOrder.LineUpdate,
      version,
    },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("purchase-order.remove-line", {
    payload: { id: PurchaseOrderId, lineId: PurchaseOrder.LineId, version },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("purchase-order.submit", {
    payload: { id: PurchaseOrderId, comment: Schema.optionalKey(Document.Text), version },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("purchase-order.revise", {
    payload: { id: PurchaseOrderId, version },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("purchase-order.send", {
    payload: { id: PurchaseOrderId, version },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("purchase-order.amend", {
    payload: { id: PurchaseOrderId, input: PurchaseOrder.AmendInput, version },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("purchase-order.cancel", {
    payload: { id: PurchaseOrderId, input: PurchaseOrder.CancelInput, version },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("purchase-order.close", {
    payload: { id: PurchaseOrderId, version },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("purchase-order.reopen", {
    payload: { id: PurchaseOrderId, version },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("purchase-order.archive", {
    payload: { id: PurchaseOrderId, version },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("purchase-order.restore", {
    payload: { id: PurchaseOrderId, version },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("purchase-orders.")
  .middleware(Api.RpcContext);

/** The query of `PurchaseOrderDocuments`. */
export const OrderDocumentRpcs = RpcGroup.make(
  Rpc.make("purchase-order.document", {
    payload: { id: PurchaseOrderId, ...Printed.WriteOptions.fields },
    success: PurchaseOrderDocument.schema,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("purchase-order-documents.")
  .middleware(Api.RpcContext);

/** Every command and query of `Receiving`. */
export const ReceivingRpcs = RpcGroup.make(
  Rpc.make("receiving.receive", {
    payload: { id: PurchaseOrderId, input: PurchaseOrder.ReceiveInput, version },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("receiving.confirm-shipment", {
    payload: { id: PurchaseOrderId, input: PurchaseOrder.ReceiveInput, version },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("receiving.inspect", {
    payload: { id: PurchaseOrderId, input: PurchaseOrder.ReceiveInput, version },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("receiving.record-bill", {
    payload: { id: PurchaseOrderId, input: PurchaseOrder.BillInput, version },
    success: PurchaseOrder.PurchaseOrder,
    error,
  }),
  Rpc.make("receiving.match-data", {
    payload: { id: PurchaseOrderId },
    success: MatchData.MatchData,
    error,
  }),
  Rpc.make("receiving.received-not-billed", {
    payload: Requests.ReportUnbilled,
    success: Api.page(MatchData.Unbilled),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("purchase-receiving.")
  .middleware(Api.RpcContext);

/** Every command and query of `PurchaseReturns`. */
export const ReturnRpcs = RpcGroup.make(
  Rpc.make("purchase-return.create", {
    payload: PurchaseReturn.CreateInput,
    success: PurchaseReturn.PurchaseReturn,
    error,
  }),
  Rpc.make("purchase-return.get", {
    payload: { id: PurchaseReturnId },
    success: PurchaseReturn.PurchaseReturn,
    error,
  }),
  Rpc.make("purchase-return.list", {
    payload: Requests.ListReturns,
    success: Api.page(PurchaseReturn.PurchaseReturn),
    error,
  }),
  Rpc.make("purchase-return.update", {
    payload: { id: PurchaseReturnId, input: PurchaseReturn.UpdateInput, version },
    success: PurchaseReturn.PurchaseReturn,
    error,
  }),
  Rpc.make("purchase-return.send", {
    payload: { id: PurchaseReturnId, version },
    success: PurchaseReturn.PurchaseReturn,
    error,
  }),
  Rpc.make("purchase-return.cancel", {
    payload: { id: PurchaseReturnId, reason: Schema.optionalKey(Document.Text), version },
    success: PurchaseReturn.PurchaseReturn,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("purchase-returns.")
  .middleware(Api.RpcContext);

/** Every command and query of `Replenishment`. */
export const SuggestionRpcs = RpcGroup.make(
  Rpc.make("purchase-suggestion.suggest", {
    payload: Suggestion.SuggestInput,
    success: Schema.Array(Suggestion.Suggestion),
    error,
  }),
  Rpc.make("purchase-suggestion.list", {
    payload: Requests.SearchSuggestions,
    success: Api.page(Suggestion.Suggestion),
    error,
  }),
  Rpc.make("purchase-suggestion.grouped", {
    payload: Requests.GroupSuggestions,
    success: Api.page(Suggestion.Group),
    error,
  }),
  Rpc.make("purchase-suggestion.accept", {
    payload: Suggestion.AcceptInput,
    success: Schema.Array(Suggestion.Suggestion),
    error,
  }),
  Rpc.make("purchase-suggestion.dismiss", {
    payload: Suggestion.DismissInput,
    success: Schema.Array(Suggestion.Suggestion),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("purchase-suggestions.")
  .middleware(Api.RpcContext);

/** Every RPC of purchasing in one group, for a client of all of it. */
export const PurchasingRpcs: RpcGroup.RpcGroup<
  | RpcGroup.Rpcs<typeof OrderDocumentRpcs>
  | RpcGroup.Rpcs<typeof OrderRpcs>
  | RpcGroup.Rpcs<typeof ReceivingRpcs>
  | RpcGroup.Rpcs<typeof RequestRpcs>
  | RpcGroup.Rpcs<typeof RequisitionRpcs>
  | RpcGroup.Rpcs<typeof ReturnRpcs>
  | RpcGroup.Rpcs<typeof SuggestionRpcs>
> = RequisitionRpcs.merge(
  RequestRpcs,
  OrderRpcs,
  OrderDocumentRpcs,
  ReceivingRpcs,
  ReturnRpcs,
  SuggestionRpcs,
);
