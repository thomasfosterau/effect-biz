/**
 * Purchasing over JSON:API, a group for each service, so that a host serves
 * the parts it uses. {@link ReceivingGroup} is apart from {@link OrderGroup},
 * for whoever receives goods and matches bills.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link requisitionHandlers} for an example.
 *
 * @module
 */

import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as JsonApi from "../JsonApi.js";
import * as Internal from "./internal/api.js";
import * as MatchData from "./MatchData.js";
import * as PurchaseOrder from "./PurchaseOrder.js";
import type * as PurchaseOrderDocuments from "./PurchaseOrderDocuments.js";
import type * as PurchaseOrders from "./PurchaseOrders.js";
import * as PurchaseRequisition from "./PurchaseRequisition.js";
import type * as PurchaseRequisitions from "./PurchaseRequisitions.js";
import * as PurchaseReturn from "./PurchaseReturn.js";
import type * as PurchaseReturns from "./PurchaseReturns.js";
import type * as Receiving from "./Receiving.js";
import type * as Replenishment from "./Replenishment.js";
import * as RequestForQuotation from "./RequestForQuotation.js";
import type * as RequestsForQuotation from "./RequestsForQuotation.js";
import * as Suggestion from "./Suggestion.js";
import * as Groups from "./internal/httpGroups.js";
import * as Requests from "./internal/requests.js";

export {
  OrderDocumentGroup,
  OrderGroup,
  ReceivingGroup,
  RequestGroup,
  RequisitionGroup,
  ReturnGroup,
  SuggestionGroup,
} from "./internal/httpGroups.js";

const requisitionOf = (each: PurchaseRequisition.PurchaseRequisition) => ({
  type: "purchase-requisitions" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const requestOf = (each: RequestForQuotation.RequestForQuotation) => ({
  type: "requests-for-quotation" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const orderOf = (each: PurchaseOrder.PurchaseOrder) => ({
  type: "purchase-orders" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const returnOf = (each: PurchaseReturn.PurchaseReturn) => ({
  type: "purchase-returns" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const suggestionOf = (each: Suggestion.Suggestion) => ({
  type: "purchase-suggestions" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const unbilledOf = ({ orderId, ...attributes }: MatchData.Unbilled) => ({
  type: "unbilled-purchase-orders" as const,
  id: orderId,
  attributes,
});

const requisitionDocument = Effect.map((each: PurchaseRequisition.PurchaseRequisition) =>
  Handlers.data(requisitionOf(each)),
);
const requestDocument = Effect.map((each: RequestForQuotation.RequestForQuotation) =>
  Handlers.data(requestOf(each)),
);
const orderDocument = Effect.map((order: PurchaseOrder.PurchaseOrder) =>
  Handlers.data(orderOf(order)),
);
const orderList = Effect.map((orders: ReadonlyArray<PurchaseOrder.PurchaseOrder>) =>
  Handlers.collection(Array.map(orders, orderOf)),
);
const returnDocument = Effect.map((each: PurchaseReturn.PurchaseReturn) =>
  Handlers.data(returnOf(each)),
);
const suggestionList = Effect.map((suggestions: ReadonlyArray<Suggestion.Suggestion>) =>
  Handlers.collection(Array.map(suggestions, suggestionOf)),
);

/**
 * The handlers of {@link RequisitionGroup}, over `PurchaseRequisitions`. The
 * host implements the group in its own API with them, as it does each group
 * here with its own.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as PurchasingHttpApi from "@thomasfosterau/effect-biz/purchasing/HttpApi";
 *
 * // The host's API: its other groups, then the parts of purchasing it uses.
 * const HostApi = HttpApi.make("host")
 *   .add(PurchasingHttpApi.RequisitionGroup)
 *   .add(PurchasingHttpApi.OrderGroup);
 *
 * // Give them the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const RequisitionsLive = HttpApiBuilder.group(
 *   HostApi,
 *   "purchase-requisitions",
 *   (handlers) => handlers.handleAll(PurchasingHttpApi.requisitionHandlers),
 * );
 * export const OrdersLive = HttpApiBuilder.group(HostApi, "purchase-orders", (handlers) =>
 *   handlers.handleAll(PurchasingHttpApi.orderHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/purchase-orders/{id}/send"]?.post?.operationId); // "purchase-orders.purchase-order.send"
 * ```
 */
export const requisitionHandlers: JsonApi.HandlersOf<
  typeof Groups.RequisitionGroup,
  PurchaseRequisitions.PurchaseRequisitions | Api.CallerServices
> = {
  "purchase-requisition.create": ({ payload }) =>
    Internal.withRequisitions((requisitions) => requisitions.create(payload.data.attributes)).pipe(
      requisitionDocument,
    ),
  "purchase-requisition.get": ({ params }) =>
    Internal.withRequisitions((requisitions) => requisitions.get(params.id)).pipe(
      requisitionDocument,
    ),
  "purchase-requisition.list": ({ query }) =>
    Effect.gen(function* () {
      const { requesterId, partyId } = query;
      const request = yield* JsonApi.toListRequest(Requests.ListRequisitions, query);
      const page = yield* Internal.findRequisitions({
        ...request,
        holding: {
          ...(requesterId !== undefined && { requesterIds: [requesterId] }),
          ...(partyId !== undefined && { partyIds: [partyId] }),
        },
      });

      return JsonApi.collectionOf(
        page,
        requisitionOf,
        "/purchase-requisitions",
        JsonApiQuery.canonicalPairs(Groups.requisitionsQuery)(query),
      );
    }),
  "purchase-requisition.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withRequisitions((requisitions) =>
        requisitions.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(requisitionDocument),
  "purchase-requisition.add-line": ({ params, payload: { meta } }) =>
    Internal.withRequisitions((requisitions) =>
      requisitions.addLine(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(requisitionDocument),
  "purchase-requisition.update-line": ({ params, payload: { meta } }) =>
    Internal.withRequisitions((requisitions) =>
      requisitions.updateLine(
        params.id,
        meta.lineId,
        Struct.omit(meta, ["lineId", "version"]),
        meta.version,
      ),
    ).pipe(requisitionDocument),
  "purchase-requisition.remove-line": ({ params, payload: { meta } }) =>
    Internal.withRequisitions((requisitions) =>
      requisitions.removeLine(params.id, meta.lineId, meta.version),
    ).pipe(requisitionDocument),
  "purchase-requisition.submit": ({ params, payload: { meta } }) =>
    Internal.withRequisitions((requisitions) =>
      requisitions.submit(params.id, meta.comment, meta.version),
    ).pipe(requisitionDocument),
  "purchase-requisition.revise": ({ params, payload: { meta } }) =>
    Internal.withRequisitions((requisitions) => requisitions.revise(params.id, meta.version)).pipe(
      requisitionDocument,
    ),
  "purchase-requisition.close": ({ params, payload: { meta } }) =>
    Internal.withRequisitions((requisitions) =>
      requisitions.close(params.id, meta.reason, meta.version),
    ).pipe(requisitionDocument),
  "purchase-requisition.archive": ({ params, payload: { meta } }) =>
    Internal.withRequisitions((requisitions) => requisitions.archive(params.id, meta.version)).pipe(
      requisitionDocument,
    ),
  "purchase-requisition.restore": ({ params, payload: { meta } }) =>
    Internal.withRequisitions((requisitions) => requisitions.restore(params.id, meta.version)).pipe(
      requisitionDocument,
    ),
};

/** The handlers of {@link RequestGroup}, over `RequestsForQuotation`. */
export const requestHandlers: JsonApi.HandlersOf<
  typeof Groups.RequestGroup,
  RequestsForQuotation.RequestsForQuotation | Api.CallerServices
> = {
  "request-for-quotation.create": ({ payload }) =>
    Internal.withRequests((requests) => requests.create(payload.data.attributes)).pipe(
      requestDocument,
    ),
  "request-for-quotation.get": ({ params }) =>
    Internal.withRequests((requests) => requests.get(params.id)).pipe(requestDocument),
  "request-for-quotation.list": ({ query }) =>
    Effect.gen(function* () {
      const { supplierId } = query;
      const request = yield* JsonApi.toListRequest(Requests.ListRequests, query);
      const page = yield* Internal.findRequests({
        ...request,
        holding: { ...(supplierId !== undefined && { supplierIds: [supplierId] }) },
      });

      return JsonApi.collectionOf(
        page,
        requestOf,
        "/requests-for-quotation",
        JsonApiQuery.canonicalPairs(Groups.requestsQuery)(query),
      );
    }),
  "request-for-quotation.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withRequests((requests) =>
        requests.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(requestDocument),
  "request-for-quotation.add-line": ({ params, payload: { meta } }) =>
    Internal.withRequests((requests) =>
      requests.addLine(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(requestDocument),
  "request-for-quotation.remove-line": ({ params, payload: { meta } }) =>
    Internal.withRequests((requests) =>
      requests.removeLine(params.id, meta.lineId, meta.version),
    ).pipe(requestDocument),
  "request-for-quotation.send": ({ params, payload: { meta } }) =>
    Internal.withRequests((requests) => requests.send(params.id, meta.version)).pipe(
      requestDocument,
    ),
  "request-for-quotation.quote": ({ params, payload: { meta } }) =>
    Internal.withRequests((requests) =>
      requests.quote(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(requestDocument),
  "request-for-quotation.compare": ({ params }) =>
    Effect.map(
      Internal.withRequests((requests) => requests.compare(params.id)),
      (lines) => ({ meta: { lines } }),
    ),
  "request-for-quotation.award": ({ params, payload: { meta } }) =>
    Internal.withRequests((requests) => requests.award(params.id, meta)).pipe(orderList),
  "request-for-quotation.close": ({ params, payload: { meta } }) =>
    Internal.withRequests((requests) => requests.close(params.id, meta.reason, meta.version)).pipe(
      requestDocument,
    ),
  "request-for-quotation.archive": ({ params, payload: { meta } }) =>
    Internal.withRequests((requests) => requests.archive(params.id, meta.version)).pipe(
      requestDocument,
    ),
  "request-for-quotation.restore": ({ params, payload: { meta } }) =>
    Internal.withRequests((requests) => requests.restore(params.id, meta.version)).pipe(
      requestDocument,
    ),
};

/** The handlers of {@link OrderGroup}, over `PurchaseOrders`. */
export const orderHandlers: JsonApi.HandlersOf<
  typeof Groups.OrderGroup,
  PurchaseOrders.PurchaseOrders | Api.CallerServices
> = {
  "purchase-order.create": ({ payload }) =>
    Internal.withOrders((orders) => orders.create(payload.data.attributes)).pipe(orderDocument),
  "purchase-order.create-from-requisition": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.createFromRequisition(params.id, meta)).pipe(orderList),
  "purchase-order.get": ({ params }) =>
    Internal.withOrders((orders) => orders.get(params.id)).pipe(orderDocument),
  "purchase-order.list": ({ query }) =>
    Effect.gen(function* () {
      const { requisitionId, salesOrderId, customerId } = query;
      const request = yield* JsonApi.toListRequest(Requests.ListOrders, query);
      const page = yield* Internal.findOrders({
        ...request,
        holding: {
          ...(requisitionId !== undefined && { requisitionIds: [requisitionId] }),
          ...(salesOrderId !== undefined && { salesOrderIds: [salesOrderId] }),
          ...(customerId !== undefined && { customerIds: [customerId] }),
        },
      });

      return JsonApi.collectionOf(
        page,
        orderOf,
        "/purchase-orders",
        JsonApiQuery.canonicalPairs(Groups.ordersQuery)(query),
      );
    }),
  "purchase-order.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withOrders((orders) => orders.update(params.id, data.attributes, data.meta.version)),
    ).pipe(orderDocument),
  "purchase-order.add-line": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.addLine(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(orderDocument),
  "purchase-order.update-line": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.updateLine(
        params.id,
        meta.lineId,
        Struct.omit(meta, ["lineId", "version"]),
        meta.version,
      ),
    ).pipe(orderDocument),
  "purchase-order.remove-line": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.removeLine(params.id, meta.lineId, meta.version)).pipe(
      orderDocument,
    ),
  "purchase-order.submit": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.submit(params.id, meta.comment, meta.version)).pipe(
      orderDocument,
    ),
  "purchase-order.revise": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.revise(params.id, meta.version)).pipe(orderDocument),
  "purchase-order.send": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.send(params.id, meta.version)).pipe(orderDocument),
  "purchase-order.amend": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.amend(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(orderDocument),
  "purchase-order.cancel": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.cancel(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(orderDocument),
  "purchase-order.close": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.close(params.id, meta.version)).pipe(orderDocument),
  "purchase-order.reopen": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.reopen(params.id, meta.version)).pipe(orderDocument),
  "purchase-order.archive": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.archive(params.id, meta.version)).pipe(orderDocument),
  "purchase-order.restore": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.restore(params.id, meta.version)).pipe(orderDocument),
};

/** The handlers of {@link OrderDocumentGroup}, over `PurchaseOrderDocuments`. */
export const orderDocumentHandlers: JsonApi.HandlersOf<
  typeof Groups.OrderDocumentGroup,
  PurchaseOrderDocuments.PurchaseOrderDocuments | Api.CallerServices
> = {
  "purchase-order.document": ({ params, payload }) =>
    Effect.map(
      Internal.withOrderDocuments((documents) => documents.get(params.id, payload.meta)),
      (meta) => ({ meta }),
    ),
};

/** The handlers of {@link ReceivingGroup}, over `Receiving`. */
export const receivingHandlers: JsonApi.HandlersOf<
  typeof Groups.ReceivingGroup,
  Receiving.Receiving | Api.CallerServices
> = {
  "receiving.receive": ({ params, payload: { meta } }) =>
    Internal.withReceiving((receiving) =>
      receiving.receive(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(orderDocument),
  "receiving.confirm-shipment": ({ params, payload: { meta } }) =>
    Internal.withReceiving((receiving) =>
      receiving.confirmShipment(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(orderDocument),
  "receiving.inspect": ({ params, payload: { meta } }) =>
    Internal.withReceiving((receiving) =>
      receiving.inspect(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(orderDocument),
  "receiving.record-bill": ({ params, payload: { meta } }) =>
    Internal.withReceiving((receiving) =>
      receiving.recordBill(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(orderDocument),
  "receiving.match-data": ({ params }) =>
    Effect.map(
      Internal.withReceiving((receiving) => receiving.matchData(params.id)),
      (meta) => ({ meta }),
    ),
  "receiving.received-not-billed": ({ query }) =>
    Effect.gen(function* () {
      const { query: _, ...request } = yield* JsonApi.toListRequest(
        Requests.ListOrders,
        Struct.pick(query, ["page"]),
      );
      const page = yield* Internal.reportUnbilled({
        ...Struct.pick(query, ["companyId", "supplierId"]),
        ...request,
      });

      return JsonApi.collectionOf(
        page,
        unbilledOf,
        "/unbilled-purchase-orders",
        JsonApiQuery.canonicalPairs(Groups.unbilledQuery)(query),
      );
    }),
};

/** The handlers of {@link ReturnGroup}, over `PurchaseReturns`. */
export const returnHandlers: JsonApi.HandlersOf<
  typeof Groups.ReturnGroup,
  PurchaseReturns.PurchaseReturns | Api.CallerServices
> = {
  "purchase-return.create": ({ payload }) =>
    Internal.withReturns((returns) => returns.create(payload.data.attributes)).pipe(returnDocument),
  "purchase-return.get": ({ params }) =>
    Internal.withReturns((returns) => returns.get(params.id)).pipe(returnDocument),
  "purchase-return.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Requests.ListReturns, query);

      return JsonApi.collectionOf(
        yield* Internal.findReturns(request),
        returnOf,
        "/purchase-returns",
        JsonApiQuery.canonicalPairs(Groups.returnsQuery)(query),
      );
    }),
  "purchase-return.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withReturns((returns) =>
        returns.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(returnDocument),
  "purchase-return.send": ({ params, payload: { meta } }) =>
    Internal.withReturns((returns) => returns.send(params.id, meta.version)).pipe(returnDocument),
  "purchase-return.cancel": ({ params, payload: { meta } }) =>
    Internal.withReturns((returns) => returns.cancel(params.id, meta.reason, meta.version)).pipe(
      returnDocument,
    ),
};

/** The handlers of {@link SuggestionGroup}, over `Replenishment`. */
export const suggestionHandlers: JsonApi.HandlersOf<
  typeof Groups.SuggestionGroup,
  Replenishment.Replenishment | Api.CallerServices
> = {
  "purchase-suggestion.suggest": ({ payload: { meta } }) =>
    Internal.withReplenishment((replenishment) => replenishment.suggest(meta)).pipe(suggestionList),
  "purchase-suggestion.list": ({ query }) =>
    Effect.gen(function* () {
      const { supplierId } = query;
      const request = yield* JsonApi.toListRequest(Requests.ListSuggestions, query);
      const page = yield* Internal.findSuggestions({
        ...request,
        holding: { ...(supplierId !== undefined && { supplierIds: [supplierId] }) },
      });

      return JsonApi.collectionOf(
        page,
        suggestionOf,
        "/purchase-suggestions",
        JsonApiQuery.canonicalPairs(Groups.suggestionsQuery)(query),
      );
    }),
  "purchase-suggestion.grouped": ({ payload }) =>
    Effect.map(Internal.groupSuggestions(payload.meta), (meta) => ({ meta })),
  "purchase-suggestion.accept": ({ payload: { meta } }) =>
    Internal.withReplenishment((replenishment) => replenishment.accept(meta)).pipe(suggestionList),
  "purchase-suggestion.dismiss": ({ payload: { meta } }) =>
    Internal.withReplenishment((replenishment) => replenishment.dismiss(meta)).pipe(suggestionList),
};
