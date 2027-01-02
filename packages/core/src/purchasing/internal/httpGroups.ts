/**
 * Purchasing's JSON:API groups, without their handlers: what a client shares
 * with the host. A browser loads it, so nothing here may need a service.
 *
 * @internal
 */

import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as HttpApi from "effect/http-api/HttpApi";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../../Api.js";
import * as CalendarDate from "../../CalendarDate.js";
import * as Printed from "../../Document.js";
import * as JsonApi from "../../JsonApi.js";
import * as Party from "../../party/Party.js";
import * as Document from "../Document.js";
import * as MatchData from "../MatchData.js";
import * as PurchaseOrder from "../PurchaseOrder.js";
import { PurchaseOrderDocument } from "../PurchaseOrderDocument.js";
import * as PurchaseRequisition from "../PurchaseRequisition.js";
import * as PurchaseReturn from "../PurchaseReturn.js";
import * as RequestForQuotation from "../RequestForQuotation.js";
import * as Suggestion from "../Suggestion.js";
import * as Requests from "./requests.js";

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

const { fields: returnFields } = PurchaseReturn.PurchaseReturn;

const ReturnResource = Resource.make("purchase-returns", {
  id: PurchaseReturn.PurchaseReturnId,
  attributes: {
    ...Struct.omit(returnFields, ["id", "audit"]),
    companyId: returnFields.companyId.pipe(equality),
    number: returnFields.number.pipe(equality),
    orderId: returnFields.orderId.pipe(equality),
    supplierId: returnFields.supplierId.pipe(equality),
    status: returnFields.status.pipe(equality),
  },
  meta: JsonApi.Meta,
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

const UnbilledResource = Resource.make("unbilled-purchase-orders", {
  /** The order's id. */
  id: PurchaseOrder.PurchaseOrderId,
  attributes: Struct.omit(MatchData.Unbilled.fields, ["orderId"]),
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
const ReturnDocument = responseOf("PurchaseReturnDocument", ReturnResource.document());
const SuggestionList = responseOf("PurchaseSuggestionList", SuggestionResource.collection());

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

/** The query parameters of the list of requisitions. */
export const requisitionsQuery = JsonApiQuery.schema(RequisitionResource, {
  filter: true,
  sort: ["number"],
  page: JsonApi.page,
  parameters: { archivedState, requesterId: Schema.optionalKey(Schema.String), partyId: party },
});

/** The query parameters of the list of requests for quotation. */
export const requestsQuery = JsonApiQuery.schema(RequestResource, {
  filter: true,
  sort: ["number"],
  page: JsonApi.page,
  parameters: { archivedState, supplierId: party },
});

/** The query parameters of the list of orders. */
export const ordersQuery = JsonApiQuery.schema(OrderResource, {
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

/** The query parameters of the list of returns. */
export const returnsQuery = JsonApiQuery.schema(ReturnResource, {
  filter: true,
  sort: ["number"],
  page: JsonApi.page,
  parameters: { archivedState },
});

/** The query parameters of the list of suggestions. */
export const suggestionsQuery = JsonApiQuery.schema(SuggestionResource, {
  filter: true,
  sort: ["warehouseId"],
  page: JsonApi.page,
  parameters: { archivedState, supplierId: party },
});

/** The query parameters of the list of orders that are not billed. */
export const unbilledQuery = JsonApiQuery.schema(UnbilledResource, {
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
      payload: JsonApi.createPayload("purchase-requisitions", PurchaseRequisition.CreateInput),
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
      payload: JsonApi.actionPayload({ ...PurchaseRequisition.LineInput.fields, version }),
      success: RequisitionDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequisitionResource, "purchase-requisition.update-line", {
      path: "/purchase-requisitions/:id/update-line",
      payload: JsonApi.actionPayload({
        lineId: PurchaseRequisition.LineId,
        ...PurchaseRequisition.LineUpdate.fields,
        version,
      }),
      success: RequisitionDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequisitionResource, "purchase-requisition.remove-line", {
      path: "/purchase-requisitions/:id/remove-line",
      payload: JsonApi.actionPayload({ lineId: PurchaseRequisition.LineId, version }),
      success: RequisitionDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequisitionResource, "purchase-requisition.submit", {
      path: "/purchase-requisitions/:id/submit",
      payload: JsonApi.actionPayload({ comment: Schema.optionalKey(Document.Text), version }),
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
      payload: JsonApi.actionPayload({ reason: Schema.optionalKey(Document.Text), version }),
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
      payload: JsonApi.createPayload("requests-for-quotation", RequestForQuotation.CreateInput),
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
      payload: JsonApi.actionPayload({ ...RequestForQuotation.LineInput.fields, version }),
      success: RequestDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequestResource, "request-for-quotation.remove-line", {
      path: "/requests-for-quotation/:id/remove-line",
      payload: JsonApi.actionPayload({ lineId: RequestForQuotation.LineId, version }),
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
      payload: JsonApi.actionPayload({ ...RequestForQuotation.QuoteInput.fields, version }),
      success: RequestDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RequestResource, "request-for-quotation.compare", {
      path: "/requests-for-quotation/:id/compare",
      success: JsonApi.actionPayload({ lines: Schema.Array(RequestForQuotation.Comparison) }),
      error: [JsonApi.NotFound, JsonApi.BusinessRuleViolation],
    }),
    Endpoint.action(RequestResource, "request-for-quotation.award", {
      path: "/requests-for-quotation/:id/award",
      payload: JsonApi.actionPayload(RequestForQuotation.AwardInput.fields),
      success: OrderList,
      error: ruleErrors,
    }),
    Endpoint.action(RequestResource, "request-for-quotation.close", {
      path: "/requests-for-quotation/:id/close",
      payload: JsonApi.actionPayload({ reason: Schema.optionalKey(Document.Text), version }),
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
      payload: JsonApi.createPayload("purchase-orders", PurchaseOrder.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(OrderResource, "purchase-order.create-from-requisition", {
      path: "/purchase-requisitions/:id/convert-to-orders",
      params: { id: Document.PurchaseRequisitionId },
      payload: JsonApi.actionPayload(PurchaseOrder.FromRequisitionInput.fields),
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
      payload: JsonApi.actionPayload({ ...PurchaseOrder.LineInput.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "purchase-order.update-line", {
      path: "/purchase-orders/:id/update-line",
      payload: JsonApi.actionPayload({
        lineId: PurchaseOrder.LineId,
        ...PurchaseOrder.LineUpdate.fields,
        version,
      }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "purchase-order.remove-line", {
      path: "/purchase-orders/:id/remove-line",
      payload: JsonApi.actionPayload({ lineId: PurchaseOrder.LineId, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "purchase-order.submit", {
      path: "/purchase-orders/:id/submit",
      payload: JsonApi.actionPayload({ comment: Schema.optionalKey(Document.Text), version }),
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
      payload: JsonApi.actionPayload({ ...PurchaseOrder.AmendInput.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "purchase-order.cancel", {
      path: "/purchase-orders/:id/cancel",
      payload: JsonApi.actionPayload({ ...PurchaseOrder.CancelInput.fields, version }),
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

/** The query of `PurchaseOrderDocuments`. */
export const OrderDocumentGroup = Group.make("purchase-order-documents")
  .add(
    Endpoint.action(OrderResource, "purchase-order.document", {
      path: "/purchase-orders/:id/document",
      payload: JsonApi.actionPayload(Printed.WriteOptions.fields),
      success: JsonApi.actionPayload(PurchaseOrderDocument.schema.fields),
      error: [JsonApi.NotFound, JsonApi.ValidationError],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `Receiving`. */
export const ReceivingGroup = Group.make("purchase-receiving")
  .add(
    Endpoint.action(OrderResource, "receiving.receive", {
      path: "/purchase-orders/:id/receive",
      payload: JsonApi.actionPayload({ ...PurchaseOrder.ReceiveInput.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "receiving.confirm-shipment", {
      path: "/purchase-orders/:id/confirm-shipment",
      payload: JsonApi.actionPayload({ ...PurchaseOrder.ReceiveInput.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "receiving.inspect", {
      path: "/purchase-orders/:id/inspect",
      payload: JsonApi.actionPayload({ ...PurchaseOrder.ReceiveInput.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "receiving.record-bill", {
      path: "/purchase-orders/:id/record-bill",
      payload: JsonApi.actionPayload({ ...PurchaseOrder.BillInput.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "receiving.match-data", {
      path: "/purchase-orders/:id/match-data",
      success: JsonApi.actionPayload(MatchData.MatchData.fields),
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

/** Every command and query of `PurchaseReturns`. */
export const ReturnGroup = Group.make("purchase-returns")
  .add(
    Endpoint.create(ReturnResource, {
      identifier: "purchase-return.create",
      payload: JsonApi.createPayload("purchase-returns", PurchaseReturn.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(ReturnResource, { identifier: "purchase-return.get", error: JsonApi.NotFound }),
    Endpoint.list(ReturnResource, {
      identifier: "purchase-return.list",
      query: returnsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(ReturnResource, {
      identifier: "purchase-return.update",
      payload: updatePayload(
        "purchase-returns",
        PurchaseReturn.PurchaseReturnId,
        PurchaseReturn.UpdateInput,
      ),
      error: ruleErrors,
    }),
    Endpoint.action(ReturnResource, "purchase-return.send", {
      path: "/purchase-returns/:id/send",
      payload: JsonApi.VersionPayload,
      success: ReturnDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ReturnResource, "purchase-return.cancel", {
      path: "/purchase-returns/:id/cancel",
      payload: JsonApi.actionPayload({ reason: Schema.optionalKey(Document.Text), version }),
      success: ReturnDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `Replenishment`. */
export const SuggestionGroup = Group.make("purchase-suggestions")
  .add(
    Endpoint.collectionAction(SuggestionResource, "purchase-suggestion.suggest", {
      path: "/purchase-suggestions/suggest",
      payload: JsonApi.actionPayload(Suggestion.SuggestInput.fields),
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
      payload: JsonApi.actionPayload(Requests.GroupSuggestions.fields),
      success: JsonApi.actionPayload(Api.page(Suggestion.Group).fields),
      error: JsonApi.ValidationError,
    }),
    Endpoint.collectionAction(SuggestionResource, "purchase-suggestion.accept", {
      path: "/purchase-suggestions/accept",
      payload: JsonApi.actionPayload(Suggestion.AcceptInput.fields),
      success: SuggestionList,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(SuggestionResource, "purchase-suggestion.dismiss", {
      path: "/purchase-suggestions/dismiss",
      payload: JsonApi.actionPayload(Suggestion.DismissInput.fields),
      success: SuggestionList,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every group of purchasing in one API, for a client of all of it. */
export const PurchasingApi: HttpApi.HttpApi<
  "purchasing",
  | typeof OrderDocumentGroup
  | typeof OrderGroup
  | typeof ReceivingGroup
  | typeof RequestGroup
  | typeof RequisitionGroup
  | typeof ReturnGroup
  | typeof SuggestionGroup
> = HttpApi.make("purchasing")
  .add(RequisitionGroup)
  .add(RequestGroup)
  .add(OrderGroup)
  .add(OrderDocumentGroup)
  .add(ReceivingGroup)
  .add(ReturnGroup)
  .add(SuggestionGroup);
