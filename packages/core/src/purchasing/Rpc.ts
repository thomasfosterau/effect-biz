/**
 * Purchasing over `effect/rpc`, a group for each service, so that a host
 * serves the parts it uses.
 *
 * See {@link layerRequisitions} for an example.
 *
 * @module
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Api from "../Api.js";
import * as Audit from "../Audit.js";
import * as Printed from "../Document.js";
import * as Document from "./Document.js";
import * as Internal from "./internal/api.js";
import * as MatchData from "./MatchData.js";
import * as PurchaseOrder from "./PurchaseOrder.js";
import { PurchaseOrderDocument } from "./PurchaseOrderDocument.js";
import * as PurchaseRequisition from "./PurchaseRequisition.js";
import * as RequestForQuotation from "./RequestForQuotation.js";
import * as Suggestion from "./Suggestion.js";

const { PurchaseRequisitionId, RequestForQuotationId, PurchaseOrderId } = Document;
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
    payload: Internal.SearchRequisitions,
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
    payload: Internal.SearchRequests,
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
    payload: Internal.SearchOrders,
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
    payload: Internal.ReportUnbilled,
    success: Api.page(MatchData.Unbilled),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("purchase-receiving.")
  .middleware(Api.RpcContext);

/** Every command and query of `Replenishment`. */
export const SuggestionRpcs = RpcGroup.make(
  Rpc.make("purchase-suggestion.suggest", {
    payload: Suggestion.SuggestInput,
    success: Schema.Array(Suggestion.Suggestion),
    error,
  }),
  Rpc.make("purchase-suggestion.list", {
    payload: Internal.SearchSuggestions,
    success: Api.page(Suggestion.Suggestion),
    error,
  }),
  Rpc.make("purchase-suggestion.grouped", {
    payload: Internal.GroupSuggestions,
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

/**
 * The handlers of {@link RequisitionRpcs}, over `PurchaseRequisitions`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as PurchasingRpc from "@thomasfosterau/effect-biz/purchasing/Rpc";
 *
 * // Give it the services, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(PurchasingRpc.RequisitionRpcs).pipe(
 *   Layer.provide(PurchasingRpc.layerRequisitions),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * const { requests } = PurchasingRpc.RequisitionRpcs;
 * console.log(requests.has("purchase-requisitions.purchase-requisition.submit")); // true
 * ```
 */
export const layerRequisitions = RequisitionRpcs.toLayer({
  "purchase-requisitions.purchase-requisition.create": (input) =>
    Internal.withRequisitions((requisitions) => requisitions.create(input)),
  "purchase-requisitions.purchase-requisition.get": ({ id }) =>
    Internal.withRequisitions((requisitions) => requisitions.get(id)),
  "purchase-requisitions.purchase-requisition.list": Internal.findRequisitions,
  "purchase-requisitions.purchase-requisition.update": (payload) =>
    Internal.withRequisitions((requisitions) =>
      requisitions.update(payload.id, payload.input, payload.version),
    ),
  "purchase-requisitions.purchase-requisition.add-line": (payload) =>
    Internal.withRequisitions((requisitions) =>
      requisitions.addLine(payload.id, payload.input, payload.version),
    ),
  "purchase-requisitions.purchase-requisition.update-line": (payload) =>
    Internal.withRequisitions((requisitions) =>
      requisitions.updateLine(payload.id, payload.lineId, payload.input, payload.version),
    ),
  "purchase-requisitions.purchase-requisition.remove-line": (payload) =>
    Internal.withRequisitions((requisitions) =>
      requisitions.removeLine(payload.id, payload.lineId, payload.version),
    ),
  "purchase-requisitions.purchase-requisition.submit": (payload) =>
    Internal.withRequisitions((requisitions) =>
      requisitions.submit(payload.id, payload.comment, payload.version),
    ),
  "purchase-requisitions.purchase-requisition.revise": (payload) =>
    Internal.withRequisitions((requisitions) => requisitions.revise(payload.id, payload.version)),
  "purchase-requisitions.purchase-requisition.close": (payload) =>
    Internal.withRequisitions((requisitions) =>
      requisitions.close(payload.id, payload.reason, payload.version),
    ),
  "purchase-requisitions.purchase-requisition.archive": (payload) =>
    Internal.withRequisitions((requisitions) => requisitions.archive(payload.id, payload.version)),
  "purchase-requisitions.purchase-requisition.restore": (payload) =>
    Internal.withRequisitions((requisitions) => requisitions.restore(payload.id, payload.version)),
});

/** The handlers of {@link RequestRpcs}, over `RequestsForQuotation`. */
export const layerRequests = RequestRpcs.toLayer({
  "requests-for-quotation.request-for-quotation.create": (input) =>
    Internal.withRequests((requests) => requests.create(input)),
  "requests-for-quotation.request-for-quotation.get": ({ id }) =>
    Internal.withRequests((requests) => requests.get(id)),
  "requests-for-quotation.request-for-quotation.list": Internal.findRequests,
  "requests-for-quotation.request-for-quotation.update": (payload) =>
    Internal.withRequests((requests) =>
      requests.update(payload.id, payload.input, payload.version),
    ),
  "requests-for-quotation.request-for-quotation.add-line": (payload) =>
    Internal.withRequests((requests) =>
      requests.addLine(payload.id, payload.input, payload.version),
    ),
  "requests-for-quotation.request-for-quotation.remove-line": (payload) =>
    Internal.withRequests((requests) =>
      requests.removeLine(payload.id, payload.lineId, payload.version),
    ),
  "requests-for-quotation.request-for-quotation.send": (payload) =>
    Internal.withRequests((requests) => requests.send(payload.id, payload.version)),
  "requests-for-quotation.request-for-quotation.quote": (payload) =>
    Internal.withRequests((requests) => requests.quote(payload.id, payload.input, payload.version)),
  "requests-for-quotation.request-for-quotation.compare": ({ id }) =>
    Internal.withRequests((requests) => requests.compare(id)),
  "requests-for-quotation.request-for-quotation.award": ({ id, input }) =>
    Internal.withRequests((requests) => requests.award(id, input)),
  "requests-for-quotation.request-for-quotation.close": (payload) =>
    Internal.withRequests((requests) =>
      requests.close(payload.id, payload.reason, payload.version),
    ),
  "requests-for-quotation.request-for-quotation.archive": (payload) =>
    Internal.withRequests((requests) => requests.archive(payload.id, payload.version)),
  "requests-for-quotation.request-for-quotation.restore": (payload) =>
    Internal.withRequests((requests) => requests.restore(payload.id, payload.version)),
});

/** The handlers of {@link OrderRpcs}, over `PurchaseOrders`. */
export const layerOrders = OrderRpcs.toLayer({
  "purchase-orders.purchase-order.create": (input) =>
    Internal.withOrders((orders) => orders.create(input)),
  "purchase-orders.purchase-order.create-from-requisition": ({ requisitionId, input }) =>
    Internal.withOrders((orders) => orders.createFromRequisition(requisitionId, input)),
  "purchase-orders.purchase-order.get": ({ id }) => Internal.withOrders((orders) => orders.get(id)),
  "purchase-orders.purchase-order.list": Internal.findOrders,
  "purchase-orders.purchase-order.update": (payload) =>
    Internal.withOrders((orders) => orders.update(payload.id, payload.input, payload.version)),
  "purchase-orders.purchase-order.add-line": (payload) =>
    Internal.withOrders((orders) => orders.addLine(payload.id, payload.input, payload.version)),
  "purchase-orders.purchase-order.update-line": (payload) =>
    Internal.withOrders((orders) =>
      orders.updateLine(payload.id, payload.lineId, payload.input, payload.version),
    ),
  "purchase-orders.purchase-order.remove-line": (payload) =>
    Internal.withOrders((orders) => orders.removeLine(payload.id, payload.lineId, payload.version)),
  "purchase-orders.purchase-order.submit": (payload) =>
    Internal.withOrders((orders) => orders.submit(payload.id, payload.comment, payload.version)),
  "purchase-orders.purchase-order.revise": (payload) =>
    Internal.withOrders((orders) => orders.revise(payload.id, payload.version)),
  "purchase-orders.purchase-order.send": (payload) =>
    Internal.withOrders((orders) => orders.send(payload.id, payload.version)),
  "purchase-orders.purchase-order.amend": (payload) =>
    Internal.withOrders((orders) => orders.amend(payload.id, payload.input, payload.version)),
  "purchase-orders.purchase-order.cancel": (payload) =>
    Internal.withOrders((orders) => orders.cancel(payload.id, payload.input, payload.version)),
  "purchase-orders.purchase-order.close": (payload) =>
    Internal.withOrders((orders) => orders.close(payload.id, payload.version)),
  "purchase-orders.purchase-order.reopen": (payload) =>
    Internal.withOrders((orders) => orders.reopen(payload.id, payload.version)),
  "purchase-orders.purchase-order.archive": (payload) =>
    Internal.withOrders((orders) => orders.archive(payload.id, payload.version)),
  "purchase-orders.purchase-order.restore": (payload) =>
    Internal.withOrders((orders) => orders.restore(payload.id, payload.version)),
});

/** The handlers of {@link OrderDocumentRpcs}, over `PurchaseOrderDocuments`. */
export const layerOrderDocuments = OrderDocumentRpcs.toLayer({
  "purchase-order-documents.purchase-order.document": ({ id, ...options }) =>
    Internal.withOrderDocuments((documents) => documents.get(id, options)),
});

/** The handlers of {@link ReceivingRpcs}, over `Receiving`. */
export const layerReceiving = ReceivingRpcs.toLayer({
  "purchase-receiving.receiving.receive": (payload) =>
    Internal.withReceiving((receiving) =>
      receiving.receive(payload.id, payload.input, payload.version),
    ),
  "purchase-receiving.receiving.confirm-shipment": (payload) =>
    Internal.withReceiving((receiving) =>
      receiving.confirmShipment(payload.id, payload.input, payload.version),
    ),
  "purchase-receiving.receiving.inspect": (payload) =>
    Internal.withReceiving((receiving) =>
      receiving.inspect(payload.id, payload.input, payload.version),
    ),
  "purchase-receiving.receiving.record-bill": (payload) =>
    Internal.withReceiving((receiving) =>
      receiving.recordBill(payload.id, payload.input, payload.version),
    ),
  "purchase-receiving.receiving.match-data": ({ id }) =>
    Internal.withReceiving((receiving) => receiving.matchData(id)),
  "purchase-receiving.receiving.received-not-billed": Internal.reportUnbilled,
});

/** The handlers of {@link SuggestionRpcs}, over `Replenishment`. */
export const layerSuggestions = SuggestionRpcs.toLayer({
  "purchase-suggestions.purchase-suggestion.suggest": (input) =>
    Internal.withReplenishment((replenishment) => replenishment.suggest(input)),
  "purchase-suggestions.purchase-suggestion.list": Internal.findSuggestions,
  "purchase-suggestions.purchase-suggestion.grouped": Internal.groupSuggestions,
  "purchase-suggestions.purchase-suggestion.accept": (input) =>
    Internal.withReplenishment((replenishment) => replenishment.accept(input)),
  "purchase-suggestions.purchase-suggestion.dismiss": (input) =>
    Internal.withReplenishment((replenishment) => replenishment.dismiss(input)),
});
