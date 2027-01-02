/**
 * Purchasing over `effect/rpc`, a group for each service, so that a host
 * serves the parts it uses.
 *
 * See {@link layerRequisitions} for an example.
 *
 * @module
 */

import * as Internal from "./internal/api.js";
import * as Groups from "./internal/rpcGroups.js";

export {
  OrderDocumentRpcs,
  OrderRpcs,
  ReceivingRpcs,
  RequestRpcs,
  RequisitionRpcs,
  ReturnRpcs,
  SuggestionRpcs,
} from "./internal/rpcGroups.js";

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
export const layerRequisitions = Groups.RequisitionRpcs.toLayer({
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
export const layerRequests = Groups.RequestRpcs.toLayer({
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
export const layerOrders = Groups.OrderRpcs.toLayer({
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
export const layerOrderDocuments = Groups.OrderDocumentRpcs.toLayer({
  "purchase-order-documents.purchase-order.document": ({ id, ...options }) =>
    Internal.withOrderDocuments((documents) => documents.get(id, options)),
});

/** The handlers of {@link ReceivingRpcs}, over `Receiving`. */
export const layerReceiving = Groups.ReceivingRpcs.toLayer({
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

/** The handlers of {@link ReturnRpcs}, over `PurchaseReturns`. */
export const layerReturns = Groups.ReturnRpcs.toLayer({
  "purchase-returns.purchase-return.create": (input) =>
    Internal.withReturns((returns) => returns.create(input)),
  "purchase-returns.purchase-return.get": ({ id }) =>
    Internal.withReturns((returns) => returns.get(id)),
  "purchase-returns.purchase-return.list": Internal.findReturns,
  "purchase-returns.purchase-return.update": (payload) =>
    Internal.withReturns((returns) => returns.update(payload.id, payload.input, payload.version)),
  "purchase-returns.purchase-return.send": (payload) =>
    Internal.withReturns((returns) => returns.send(payload.id, payload.version)),
  "purchase-returns.purchase-return.cancel": (payload) =>
    Internal.withReturns((returns) => returns.cancel(payload.id, payload.reason, payload.version)),
});

/** The handlers of {@link SuggestionRpcs}, over `Replenishment`. */
export const layerSuggestions = Groups.SuggestionRpcs.toLayer({
  "purchase-suggestions.purchase-suggestion.suggest": (input) =>
    Internal.withReplenishment((replenishment) => replenishment.suggest(input)),
  "purchase-suggestions.purchase-suggestion.list": Internal.findSuggestions,
  "purchase-suggestions.purchase-suggestion.grouped": Internal.groupSuggestions,
  "purchase-suggestions.purchase-suggestion.accept": (input) =>
    Internal.withReplenishment((replenishment) => replenishment.accept(input)),
  "purchase-suggestions.purchase-suggestion.dismiss": (input) =>
    Internal.withReplenishment((replenishment) => replenishment.dismiss(input)),
});
