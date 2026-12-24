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

import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import type * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import type * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as JsonApi from "../JsonApi.js";
import type * as Page from "../Page.js";
import * as Party from "../party/Party.js";
import * as Document from "./Document.js";
import * as Internal from "./internal/api.js";
import * as MatchData from "./MatchData.js";
import * as PurchaseOrder from "./PurchaseOrder.js";
import type * as PurchaseOrders from "./PurchaseOrders.js";
import * as PurchaseRequisition from "./PurchaseRequisition.js";
import type * as PurchaseRequisitions from "./PurchaseRequisitions.js";
import type * as Receiving from "./Receiving.js";
import type * as Replenishment from "./Replenishment.js";
import * as RequestForQuotation from "./RequestForQuotation.js";
import type * as RequestsForQuotation from "./RequestsForQuotation.js";
import * as Suggestion from "./Suggestion.js";

const equality = Filter.able(["eq", "in"]);
const range = Filter.able(["gt", "gte", "lt", "lte"]);

const { fields: requisitionFields } = PurchaseRequisition.PurchaseRequisition;

const RequisitionResource = Resource.make("purchase-requisitions", {
  id: PurchaseRequisition.PurchaseRequisitionId,
  attributes: {
    ...Struct.omit(requisitionFields, ["id", "audit"]),
    companyId: requisitionFields.companyId.pipe(equality),
    number: requisitionFields.number.pipe(equality),
    currency: requisitionFields.currency.pipe(equality),
    status: requisitionFields.status.pipe(equality),
    source: requisitionFields.source.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const requisitionOf = (each: PurchaseRequisition.PurchaseRequisition) => ({
  type: "purchase-requisitions" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: requestFields } = RequestForQuotation.RequestForQuotation;

const RequestResource = Resource.make("requests-for-quotation", {
  id: RequestForQuotation.RequestForQuotationId,
  attributes: {
    ...Struct.omit(requestFields, ["id", "audit"]),
    companyId: requestFields.companyId.pipe(equality),
    number: requestFields.number.pipe(equality),
    currency: requestFields.currency.pipe(equality),
    status: requestFields.status.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const requestOf = (each: RequestForQuotation.RequestForQuotation) => ({
  type: "requests-for-quotation" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: orderFields } = PurchaseOrder.PurchaseOrder;

const OrderResource = Resource.make("purchase-orders", {
  id: PurchaseOrder.PurchaseOrderId,
  attributes: {
    ...Struct.omit(orderFields, ["id", "audit"]),
    companyId: orderFields.companyId.pipe(equality),
    supplierId: orderFields.supplierId.pipe(equality),
    number: orderFields.number.pipe(equality),
    currency: orderFields.currency.pipe(equality),
    status: orderFields.status.pipe(equality),
    orderedOn: CalendarDate.CalendarDate.pipe(range),
  },
  meta: JsonApi.Meta,
});

const orderOf = (each: PurchaseOrder.PurchaseOrder) => ({
  type: "purchase-orders" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const { fields: suggestionFields } = Suggestion.Suggestion;

const SuggestionResource = Resource.make("purchase-suggestions", {
  id: Suggestion.SuggestionId,
  attributes: {
    ...Struct.omit(suggestionFields, ["id", "audit"]),
    companyId: suggestionFields.companyId.pipe(equality),
    source: suggestionFields.source.pipe(equality),
    run: suggestionFields.run.pipe(equality),
    variantId: suggestionFields.variantId.pipe(equality),
    warehouseId: suggestionFields.warehouseId.pipe(equality),
    status: suggestionFields.status.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const suggestionOf = (each: Suggestion.Suggestion) => ({
  type: "purchase-suggestions" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const UnbilledResource = Resource.make("unbilled-purchase-orders", {
  /** The order's id. */
  id: PurchaseOrder.PurchaseOrderId,
  attributes: Struct.omit(MatchData.Unbilled.fields, ["orderId"]),
});

const unbilledOf = ({ orderId, ...attributes }: MatchData.Unbilled) => ({
  type: "unbilled-purchase-orders" as const,
  id: orderId,
  attributes,
});

/**
 * What an action answers with, named so that the OpenAPI document describes it
 * once. An endpoint serves a list of responses as they are given, and would
 * annotate a single one, which gives each endpoint a copy.
 */
const responseOf = <Document extends Schema.Top>(identifier: string, document: Document) =>
  [MediaType.asJsonApi(document.annotate({ identifier }), 200)] as const;

const RequisitionDocument = responseOf(
  "PurchaseRequisitionDocument",
  RequisitionResource.document(),
);
const RequestDocument = responseOf("RequestForQuotationDocument", RequestResource.document());
const OrderDocument = responseOf("PurchaseOrderDocument", OrderResource.document());
const OrderList = responseOf("PurchaseOrderList", OrderResource.collection());
const SuggestionList = responseOf("PurchaseSuggestionList", SuggestionResource.collection());

/** An action's payload: its input, in the document's `meta`. */
const actionPayload = <Fields extends Schema.Struct.Fields>(input: Fields) =>
  Schema.Struct({ meta: Schema.Struct(input) });

/** The payload that creates a resource, with a command's input as its attributes. */
const createPayload = <const Type extends string, Input extends Schema.Top>(
  type: Type,
  attributes: Input,
) => Schema.Struct({ data: Schema.Struct({ type: Schema.Literal(type), attributes }) });

/** The payload that updates a resource, with the version it was read at. */
const updatePayload = <const Type extends string, Id extends Schema.Top, Input extends Schema.Top>(
  type: Type,
  id: Id,
  attributes: Input,
) =>
  Schema.Struct({
    data: Schema.Struct({
      type: Schema.Literal(type),
      id,
      attributes,
      meta: JsonApi.VersionPayload.fields.meta,
    }),
  });

const { version } = JsonApi.VersionPayload.fields.meta.fields;

const { archivedState } = JsonApi.listParameters;

const party = Schema.optionalKey(Party.PartyId);

const requisitionsQuery = JsonApiQuery.schema(RequisitionResource, {
  filter: true,
  sort: ["number"],
  page: JsonApi.page,
  parameters: { archivedState, requesterId: Schema.optionalKey(Schema.String), partyId: party },
});

const requestsQuery = JsonApiQuery.schema(RequestResource, {
  filter: true,
  sort: ["number"],
  page: JsonApi.page,
  parameters: { archivedState, supplierId: party },
});

const ordersQuery = JsonApiQuery.schema(OrderResource, {
  filter: true,
  sort: ["number", "orderedOn"],
  page: JsonApi.page,
  parameters: {
    archivedState,
    requisitionId: Schema.optionalKey(Document.PurchaseRequisitionId),
    salesOrderId: Schema.optionalKey(Document.SalesLink.fields.orderId),
    customerId: party,
  },
});

const suggestionsQuery = JsonApiQuery.schema(SuggestionResource, {
  filter: true,
  sort: ["warehouseId"],
  page: JsonApi.page,
  parameters: { archivedState, supplierId: party },
});

const unbilledQuery = JsonApiQuery.schema(UnbilledResource, {
  page: JsonApi.page,
  parameters: MatchData.UnbilledQuery.fields,
});

/** What a command is refused with. */
const ruleErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

/** Every command and query of `PurchaseRequisitions`. */
export const RequisitionGroup = Group.make("purchase-requisitions")
  .add(
    Endpoint.create(RequisitionResource, {
      identifier: "purchase-requisition.create",
      payload: createPayload("purchase-requisitions", PurchaseRequisition.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(RequisitionResource, {
      identifier: "purchase-requisition.get",
      error: JsonApi.NotFound,
    }),
    Endpoint.list(RequisitionResource, {
      identifier: "purchase-requisition.list",
      query: requisitionsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(RequisitionResource, {
      identifier: "purchase-requisition.update",
      payload: updatePayload(
        "purchase-requisitions",
        PurchaseRequisition.PurchaseRequisitionId,
        PurchaseRequisition.UpdateInput,
      ),
      error: ruleErrors,
    }),
    Endpoint.action(RequisitionResource, "purchase-requisition.add-line", {
      path: "/purchase-requisitions/:id/add-line",
      payload: actionPayload({ ...PurchaseRequisition.LineInput.fields, version }),
      success: RequisitionDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequisitionResource, "purchase-requisition.update-line", {
      path: "/purchase-requisitions/:id/update-line",
      payload: actionPayload({
        lineId: PurchaseRequisition.LineId,
        ...PurchaseRequisition.LineUpdate.fields,
        version,
      }),
      success: RequisitionDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequisitionResource, "purchase-requisition.remove-line", {
      path: "/purchase-requisitions/:id/remove-line",
      payload: actionPayload({ lineId: PurchaseRequisition.LineId, version }),
      success: RequisitionDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequisitionResource, "purchase-requisition.submit", {
      path: "/purchase-requisitions/:id/submit",
      payload: actionPayload({ comment: Schema.optionalKey(Document.Text), version }),
      success: RequisitionDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequisitionResource, "purchase-requisition.revise", {
      path: "/purchase-requisitions/:id/revise",
      payload: JsonApi.VersionPayload,
      success: RequisitionDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequisitionResource, "purchase-requisition.close", {
      path: "/purchase-requisitions/:id/close",
      payload: actionPayload({ reason: Schema.optionalKey(Document.Text), version }),
      success: RequisitionDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequisitionResource, "purchase-requisition.archive", {
      path: "/purchase-requisitions/:id/archive",
      payload: JsonApi.VersionPayload,
      success: RequisitionDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequisitionResource, "purchase-requisition.restore", {
      path: "/purchase-requisitions/:id/restore",
      payload: JsonApi.VersionPayload,
      success: RequisitionDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `RequestsForQuotation`. */
export const RequestGroup = Group.make("requests-for-quotation")
  .add(
    Endpoint.create(RequestResource, {
      identifier: "request-for-quotation.create",
      payload: createPayload("requests-for-quotation", RequestForQuotation.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(RequestResource, {
      identifier: "request-for-quotation.get",
      error: JsonApi.NotFound,
    }),
    Endpoint.list(RequestResource, {
      identifier: "request-for-quotation.list",
      query: requestsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(RequestResource, {
      identifier: "request-for-quotation.update",
      payload: updatePayload(
        "requests-for-quotation",
        RequestForQuotation.RequestForQuotationId,
        RequestForQuotation.UpdateInput,
      ),
      error: ruleErrors,
    }),
    Endpoint.action(RequestResource, "request-for-quotation.add-line", {
      path: "/requests-for-quotation/:id/add-line",
      payload: actionPayload({ ...RequestForQuotation.LineInput.fields, version }),
      success: RequestDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequestResource, "request-for-quotation.remove-line", {
      path: "/requests-for-quotation/:id/remove-line",
      payload: actionPayload({ lineId: RequestForQuotation.LineId, version }),
      success: RequestDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequestResource, "request-for-quotation.send", {
      path: "/requests-for-quotation/:id/send",
      payload: JsonApi.VersionPayload,
      success: RequestDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequestResource, "request-for-quotation.quote", {
      path: "/requests-for-quotation/:id/quote",
      payload: actionPayload({ ...RequestForQuotation.QuoteInput.fields, version }),
      success: RequestDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequestResource, "request-for-quotation.compare", {
      path: "/requests-for-quotation/:id/compare",
      success: actionPayload({ lines: Schema.Array(RequestForQuotation.Comparison) }),
      error: [JsonApi.NotFound, JsonApi.BusinessRuleViolation],
    }),
    Endpoint.action(RequestResource, "request-for-quotation.award", {
      path: "/requests-for-quotation/:id/award",
      payload: actionPayload(RequestForQuotation.AwardInput.fields),
      success: OrderList,
      error: ruleErrors,
    }),
    Endpoint.action(RequestResource, "request-for-quotation.close", {
      path: "/requests-for-quotation/:id/close",
      payload: actionPayload({ reason: Schema.optionalKey(Document.Text), version }),
      success: RequestDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequestResource, "request-for-quotation.archive", {
      path: "/requests-for-quotation/:id/archive",
      payload: JsonApi.VersionPayload,
      success: RequestDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequestResource, "request-for-quotation.restore", {
      path: "/requests-for-quotation/:id/restore",
      payload: JsonApi.VersionPayload,
      success: RequestDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `PurchaseOrders`. */
export const OrderGroup = Group.make("purchase-orders")
  .add(
    Endpoint.create(OrderResource, {
      identifier: "purchase-order.create",
      payload: createPayload("purchase-orders", PurchaseOrder.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(OrderResource, "purchase-order.create-from-requisition", {
      path: "/purchase-requisitions/:id/convert-to-orders",
      params: { id: Document.PurchaseRequisitionId },
      payload: actionPayload(PurchaseOrder.FromRequisitionInput.fields),
      idempotency: true,
      success: OrderList,
      error: ruleErrors,
    }),
    Endpoint.get(OrderResource, { identifier: "purchase-order.get", error: JsonApi.NotFound }),
    Endpoint.list(OrderResource, {
      identifier: "purchase-order.list",
      query: ordersQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(OrderResource, {
      identifier: "purchase-order.update",
      payload: updatePayload(
        "purchase-orders",
        PurchaseOrder.PurchaseOrderId,
        PurchaseOrder.UpdateInput,
      ),
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "purchase-order.add-line", {
      path: "/purchase-orders/:id/add-line",
      payload: actionPayload({ ...PurchaseOrder.LineInput.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "purchase-order.update-line", {
      path: "/purchase-orders/:id/update-line",
      payload: actionPayload({
        lineId: PurchaseOrder.LineId,
        ...PurchaseOrder.LineUpdate.fields,
        version,
      }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "purchase-order.remove-line", {
      path: "/purchase-orders/:id/remove-line",
      payload: actionPayload({ lineId: PurchaseOrder.LineId, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "purchase-order.submit", {
      path: "/purchase-orders/:id/submit",
      payload: actionPayload({ comment: Schema.optionalKey(Document.Text), version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "purchase-order.revise", {
      path: "/purchase-orders/:id/revise",
      payload: JsonApi.VersionPayload,
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "purchase-order.send", {
      path: "/purchase-orders/:id/send",
      payload: JsonApi.VersionPayload,
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "purchase-order.amend", {
      path: "/purchase-orders/:id/amend",
      payload: actionPayload({ ...PurchaseOrder.AmendInput.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "purchase-order.cancel", {
      path: "/purchase-orders/:id/cancel",
      payload: actionPayload({ ...PurchaseOrder.CancelInput.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "purchase-order.close", {
      path: "/purchase-orders/:id/close",
      payload: JsonApi.VersionPayload,
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "purchase-order.reopen", {
      path: "/purchase-orders/:id/reopen",
      payload: JsonApi.VersionPayload,
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "purchase-order.archive", {
      path: "/purchase-orders/:id/archive",
      payload: JsonApi.VersionPayload,
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "purchase-order.restore", {
      path: "/purchase-orders/:id/restore",
      payload: JsonApi.VersionPayload,
      success: OrderDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `Receiving`. */
export const ReceivingGroup = Group.make("purchase-receiving")
  .add(
    Endpoint.action(OrderResource, "receiving.receive", {
      path: "/purchase-orders/:id/receive",
      payload: actionPayload({ ...PurchaseOrder.ReceiveInput.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "receiving.confirm-shipment", {
      path: "/purchase-orders/:id/confirm-shipment",
      payload: actionPayload({ ...PurchaseOrder.ReceiveInput.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "receiving.inspect", {
      path: "/purchase-orders/:id/inspect",
      payload: actionPayload({ ...PurchaseOrder.ReceiveInput.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "receiving.record-bill", {
      path: "/purchase-orders/:id/record-bill",
      payload: actionPayload({ ...PurchaseOrder.BillInput.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "receiving.match-data", {
      path: "/purchase-orders/:id/match-data",
      success: actionPayload(MatchData.MatchData.fields),
      error: JsonApi.NotFound,
    }),
    Endpoint.list(UnbilledResource, {
      identifier: "receiving.received-not-billed",
      path: "/unbilled-purchase-orders",
      query: unbilledQuery,
      error: [JsonApi.InvalidQuery, JsonApi.NotFound],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `Replenishment`. */
export const SuggestionGroup = Group.make("purchase-suggestions")
  .add(
    Endpoint.collectionAction(SuggestionResource, "purchase-suggestion.suggest", {
      path: "/purchase-suggestions/suggest",
      payload: actionPayload(Suggestion.SuggestInput.fields),
      success: SuggestionList,
      error: ruleErrors,
    }),
    Endpoint.list(SuggestionResource, {
      identifier: "purchase-suggestion.list",
      query: suggestionsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.collectionAction(SuggestionResource, "purchase-suggestion.grouped", {
      path: "/purchase-suggestions/grouped",
      payload: actionPayload(Internal.GroupSuggestions.fields),
      success: actionPayload(Api.page(Suggestion.Group).fields),
      error: JsonApi.ValidationError,
    }),
    Endpoint.collectionAction(SuggestionResource, "purchase-suggestion.accept", {
      path: "/purchase-suggestions/accept",
      payload: actionPayload(Suggestion.AcceptInput.fields),
      success: SuggestionList,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(SuggestionResource, "purchase-suggestion.dismiss", {
      path: "/purchase-suggestions/dismiss",
      payload: actionPayload(Suggestion.DismissInput.fields),
      success: SuggestionList,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** A handler for every endpoint of a group, with the services they need beside the request. */
type HandlersOf<Group extends HttpApiGroup.Constraint, R> = {
  readonly [
    Name in HttpApiGroup.Endpoints<Group>["identifier"]
  ]: HttpApiEndpoint.HandlerWithIdentifier<
    HttpApiGroup.Endpoints<Group>,
    Name,
    HttpApiEndpoint.MiddlewareError<
      HttpApiEndpoint.WithIdentifier<HttpApiGroup.Endpoints<Group>, Name>
    >,
    R
  >;
};

/** A page's resources as a collection document, with its links. */
const collectionOf = <A, R extends Parameters<typeof Handlers.collection>[0][number]>(
  page: Page.Page<A>,
  resourceOf: (item: A) => R,
  path: string,
  query: ReadonlyArray<JsonApiQuery.Pair>,
) =>
  Handlers.collection(Arr.map(page.items, resourceOf), {
    links: JsonApi.pageLinks(path, page, query),
  });

/** Runs an update, unless its document is of another resource than its address. */
const updateOf = <Id extends string, A, E, R>(
  params: { readonly id: Id },
  data: { readonly id: Id },
  update: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | BizError.ValidationError, R> =>
  data.id === params.id
    ? update
    : Effect.fail(BizError.invalid(["id"], "Not the id of the resource at this address"));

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
  Handlers.collection(Arr.map(orders, orderOf)),
);
const suggestionList = Effect.map((suggestions: ReadonlyArray<Suggestion.Suggestion>) =>
  Handlers.collection(Arr.map(suggestions, suggestionOf)),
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
export const requisitionHandlers: HandlersOf<
  typeof RequisitionGroup,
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
      const request = yield* JsonApi.toListRequest(Internal.ListRequisitions, query);
      const page = yield* Internal.findRequisitions({
        ...request,
        holding: {
          ...(requesterId !== undefined && { requesterIds: [requesterId] }),
          ...(partyId !== undefined && { partyIds: [partyId] }),
        },
      });
      return collectionOf(
        page,
        requisitionOf,
        "/purchase-requisitions",
        JsonApiQuery.canonicalPairs(requisitionsQuery)(query),
      );
    }),
  "purchase-requisition.update": ({ params, payload: { data } }) =>
    updateOf(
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
export const requestHandlers: HandlersOf<
  typeof RequestGroup,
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
      const request = yield* JsonApi.toListRequest(Internal.ListRequests, query);
      const page = yield* Internal.findRequests({
        ...request,
        holding: { ...(supplierId !== undefined && { supplierIds: [supplierId] }) },
      });
      return collectionOf(
        page,
        requestOf,
        "/requests-for-quotation",
        JsonApiQuery.canonicalPairs(requestsQuery)(query),
      );
    }),
  "request-for-quotation.update": ({ params, payload: { data } }) =>
    updateOf(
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
export const orderHandlers: HandlersOf<
  typeof OrderGroup,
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
      const request = yield* JsonApi.toListRequest(Internal.ListOrders, query);
      const page = yield* Internal.findOrders({
        ...request,
        holding: {
          ...(requisitionId !== undefined && { requisitionIds: [requisitionId] }),
          ...(salesOrderId !== undefined && { salesOrderIds: [salesOrderId] }),
          ...(customerId !== undefined && { customerIds: [customerId] }),
        },
      });
      return collectionOf(
        page,
        orderOf,
        "/purchase-orders",
        JsonApiQuery.canonicalPairs(ordersQuery)(query),
      );
    }),
  "purchase-order.update": ({ params, payload: { data } }) =>
    updateOf(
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

/** The handlers of {@link ReceivingGroup}, over `Receiving`. */
export const receivingHandlers: HandlersOf<
  typeof ReceivingGroup,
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
        Internal.ListOrders,
        Struct.pick(query, ["page"]),
      );
      const page = yield* Internal.reportUnbilled({
        ...Struct.pick(query, ["companyId", "supplierId"]),
        ...request,
      });
      return collectionOf(
        page,
        unbilledOf,
        "/unbilled-purchase-orders",
        JsonApiQuery.canonicalPairs(unbilledQuery)(query),
      );
    }),
};

/** The handlers of {@link SuggestionGroup}, over `Replenishment`. */
export const suggestionHandlers: HandlersOf<
  typeof SuggestionGroup,
  Replenishment.Replenishment | Api.CallerServices
> = {
  "purchase-suggestion.suggest": ({ payload: { meta } }) =>
    Internal.withReplenishment((replenishment) => replenishment.suggest(meta)).pipe(suggestionList),
  "purchase-suggestion.list": ({ query }) =>
    Effect.gen(function* () {
      const { supplierId } = query;
      const request = yield* JsonApi.toListRequest(Internal.ListSuggestions, query);
      const page = yield* Internal.findSuggestions({
        ...request,
        holding: { ...(supplierId !== undefined && { supplierIds: [supplierId] }) },
      });
      return collectionOf(
        page,
        suggestionOf,
        "/purchase-suggestions",
        JsonApiQuery.canonicalPairs(suggestionsQuery)(query),
      );
    }),
  "purchase-suggestion.grouped": ({ payload }) =>
    Effect.map(Internal.groupSuggestions(payload.meta), (meta) => ({ meta })),
  "purchase-suggestion.accept": ({ payload: { meta } }) =>
    Internal.withReplenishment((replenishment) => replenishment.accept(meta)).pipe(suggestionList),
  "purchase-suggestion.dismiss": ({ payload: { meta } }) =>
    Internal.withReplenishment((replenishment) => replenishment.dismiss(meta)).pipe(suggestionList),
};
