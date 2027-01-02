/**
 * Sales over JSON:API, a group for each service, so that a host serves the
 * parts it uses. {@link InvoicingGroup} is apart from {@link OrderGroup},
 * for finance.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link quotationHandlers} for an example.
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
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Printed from "../Document.js";
import * as JsonApi from "../JsonApi.js";
import * as Party from "../party/Party.js";
import * as Report from "../Report.js";
import * as SalesReports from "./SalesReports.js";
import * as Internal from "./internal/api.js";
import * as Fields from "./internal/fields.js";
import * as Invoicing from "./Invoicing.js";
import * as Line from "./Line.js";
import * as Quotation from "./Quotation.js";
import { QuotationDocument as PrintedQuotation } from "./QuotationDocument.js";
import type * as Quotations from "./Quotations.js";
import type * as SalesDocuments from "./SalesDocuments.js";
import * as SalesOrder from "./SalesOrder.js";
import { SalesOrderDocument as PrintedOrder } from "./SalesOrderDocument.js";
import * as SalesOrders from "./SalesOrders.js";
import * as SalesReturn from "./SalesReturn.js";
import type * as SalesReturns from "./SalesReturns.js";

const equality = Filter.able(["eq", "in"]);
const range = Filter.able(["gt", "gte", "lt", "lte"]);

const { fields: quotationFields } = Quotation.Quotation;

const QuotationResource = Resource.make("quotations", {
  id: Quotation.QuotationId,
  attributes: {
    ...Struct.omit(quotationFields, ["id", "audit"]),
    companyId: quotationFields.companyId.pipe(equality),
    customerId: quotationFields.customerId.pipe(equality),
    number: quotationFields.number.pipe(equality),
    status: Quotation.Status.pipe(equality),
    currency: quotationFields.currency.pipe(equality),
    pricedOn: CalendarDate.CalendarDate.pipe(range),
    validUntil: CalendarDate.CalendarDate.pipe(range),
  },
  meta: JsonApi.Meta,
});

const quotationOf = (quotation: Quotation.Quotation) => ({
  type: "quotations" as const,
  id: quotation.id,
  attributes: Struct.omit(quotation, ["id", "audit"]),
  meta: JsonApi.metaOf(quotation),
});

const { fields: orderFields } = SalesOrder.SalesOrder;

const OrderResource = Resource.make("sales-orders", {
  id: SalesOrder.SalesOrderId,
  attributes: {
    ...Struct.omit(orderFields, ["id", "audit"]),
    companyId: orderFields.companyId.pipe(equality),
    customerId: orderFields.customerId.pipe(equality),
    number: orderFields.number.pipe(equality),
    status: SalesOrder.Status.pipe(equality),
    currency: orderFields.currency.pipe(equality),
    pricedOn: CalendarDate.CalendarDate.pipe(range),
  },
  meta: JsonApi.Meta,
});

const orderOf = (order: SalesOrder.SalesOrder) => ({
  type: "sales-orders" as const,
  id: order.id,
  attributes: Struct.omit(order, ["id", "audit"]),
  meta: JsonApi.metaOf(order),
});

const { fields: entryFields } = SalesOrders.BookEntry;

const EntryResource = Resource.make("order-book-entries", {
  /** The order's id. */
  id: SalesOrder.SalesOrderId,
  attributes: {
    ...Struct.omit(entryFields, ["orderId"]),
    customerId: entryFields.customerId.pipe(equality),
    status: SalesOrder.Status.pipe(equality),
  },
});

const entryOf = ({ orderId, ...attributes }: SalesOrders.BookEntry) => ({
  type: "order-book-entries" as const,
  id: orderId,
  attributes,
});

const { fields: returnFields } = SalesReturn.SalesReturn;

const ReturnResource = Resource.make("sales-returns", {
  id: SalesReturn.SalesReturnId,
  attributes: {
    ...Struct.omit(returnFields, ["id", "audit"]),
    companyId: returnFields.companyId.pipe(equality),
    customerId: returnFields.customerId.pipe(equality),
    orderId: returnFields.orderId.pipe(equality),
    number: returnFields.number.pipe(equality),
    status: SalesReturn.Status.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const returnOf = (each: SalesReturn.SalesReturn) => ({
  type: "sales-returns" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

/**
 * What an action answers with, named so that the OpenAPI document describes it
 * once. An endpoint serves a list of responses as they are given, and would
 * annotate a single one, which gives each endpoint a copy.
 */
const responseOf = <Document extends Schema.Top>(identifier: string, document: Document) =>
  [MediaType.asJsonApi(document.annotate({ identifier }), 200)] as const;

const QuotationDocument = responseOf("QuotationDocument", QuotationResource.document());
const OrderDocument = responseOf("SalesOrderDocument", OrderResource.document());
const ReturnDocument = responseOf("SalesReturnDocument", ReturnResource.document());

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

/** Who and what a document is about, beside its own fields. */
const aboutParameters = {
  archivedState,
  partyId: Schema.optionalKey(Party.PartyId),
  salesRepId: Schema.optionalKey(Party.PartyId),
  opportunityId: Schema.optionalKey(Fields.OpportunityId),
};

const quotationsQuery = JsonApiQuery.schema(QuotationResource, {
  filter: true,
  sort: ["number", "pricedOn", "validUntil"],
  page: JsonApi.page,
  parameters: aboutParameters,
});

const ordersQuery = JsonApiQuery.schema(OrderResource, {
  filter: true,
  sort: ["number", "pricedOn"],
  page: JsonApi.page,
  parameters: {
    ...aboutParameters,
    quotationId: Schema.optionalKey(Quotation.QuotationId),
    formerNumber: Schema.optionalKey(Line.Text),
  },
});

const bookQuery = JsonApiQuery.schema(EntryResource, {
  filter: true,
  sort: ["number"],
  page: JsonApi.page,
  parameters: Struct.pick(aboutParameters, ["partyId", "salesRepId"]),
});

const returnsQuery = JsonApiQuery.schema(ReturnResource, {
  filter: true,
  sort: ["number"],
  page: JsonApi.page,
});

/** What a command is refused with. */
const ruleErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

/** Every command and query of `Quotations`. */
export const QuotationGroup = Group.make("quotations")
  .add(
    Endpoint.create(QuotationResource, {
      identifier: "quotation.create",
      payload: JsonApi.createPayload("quotations", Quotation.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(QuotationResource, { identifier: "quotation.get", error: JsonApi.NotFound }),
    Endpoint.list(QuotationResource, {
      identifier: "quotation.list",
      query: quotationsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(QuotationResource, {
      identifier: "quotation.update",
      payload: updatePayload("quotations", Quotation.QuotationId, Quotation.UpdateInput),
      error: ruleErrors,
    }),
    Endpoint.action(QuotationResource, "quotation.add-line", {
      path: "/quotations/:id/add-line",
      payload: JsonApi.actionPayload({ ...Line.LineInput.fields, version }),
      success: QuotationDocument,
      error: ruleErrors,
    }),
    Endpoint.action(QuotationResource, "quotation.update-line", {
      path: "/quotations/:id/update-line",
      payload: JsonApi.actionPayload({ lineId: Line.LineId, ...Line.LineUpdate.fields, version }),
      success: QuotationDocument,
      error: ruleErrors,
    }),
    Endpoint.action(QuotationResource, "quotation.remove-line", {
      path: "/quotations/:id/remove-line",
      payload: JsonApi.actionPayload({ lineId: Line.LineId, version }),
      success: QuotationDocument,
      error: ruleErrors,
    }),
    Endpoint.action(QuotationResource, "quotation.reprice", {
      path: "/quotations/:id/reprice",
      payload: JsonApi.VersionPayload,
      success: QuotationDocument,
      error: ruleErrors,
    }),
    Endpoint.action(QuotationResource, "quotation.send", {
      path: "/quotations/:id/send",
      payload: JsonApi.VersionPayload,
      success: QuotationDocument,
      error: ruleErrors,
    }),
    Endpoint.action(QuotationResource, "quotation.accept", {
      path: "/quotations/:id/accept",
      payload: JsonApi.VersionPayload,
      success: QuotationDocument,
      error: ruleErrors,
    }),
    Endpoint.action(QuotationResource, "quotation.decline", {
      path: "/quotations/:id/decline",
      payload: JsonApi.actionPayload({ reason: Schema.optionalKey(Line.Text), version }),
      success: QuotationDocument,
      error: ruleErrors,
    }),
    Endpoint.action(QuotationResource, "quotation.revise", {
      path: "/quotations/:id/revise",
      payload: JsonApi.VersionPayload,
      success: QuotationDocument,
      error: ruleErrors,
    }),
    Endpoint.action(QuotationResource, "quotation.archive", {
      path: "/quotations/:id/archive",
      payload: JsonApi.VersionPayload,
      success: QuotationDocument,
      error: ruleErrors,
    }),
    Endpoint.action(QuotationResource, "quotation.restore", {
      path: "/quotations/:id/restore",
      payload: JsonApi.VersionPayload,
      success: QuotationDocument,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(QuotationResource, "quotation.expire-due", {
      path: "/quotations/expire-due",
      success: JsonApi.actionPayload({ expired: Schema.Array(Quotation.QuotationId) }),
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `SalesOrders`. */
export const OrderGroup = Group.make("sales-orders")
  .add(
    Endpoint.create(OrderResource, {
      identifier: "sales-order.create",
      payload: JsonApi.createPayload("sales-orders", SalesOrder.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(OrderResource, "sales-order.create-from-quotation", {
      path: "/quotations/:id/convert-to-order",
      params: { id: Quotation.QuotationId },
      payload: JsonApi.actionPayload({ ...SalesOrder.FromQuotationInput.fields, version }),
      idempotency: true,
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(OrderResource, "sales-order.carry-over", {
      path: "/sales-orders/carry-over",
      payload: JsonApi.actionPayload(SalesOrder.CarryOverInput.fields),
      idempotency: true,
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.get(OrderResource, { identifier: "sales-order.get", error: JsonApi.NotFound }),
    Endpoint.list(OrderResource, {
      identifier: "sales-order.list",
      query: ordersQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.list(EntryResource, {
      identifier: "sales-order.book",
      path: "/order-book-entries",
      query: bookQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(OrderResource, {
      identifier: "sales-order.update",
      payload: updatePayload("sales-orders", SalesOrder.SalesOrderId, SalesOrder.UpdateInput),
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "sales-order.add-line", {
      path: "/sales-orders/:id/add-line",
      payload: JsonApi.actionPayload({ ...Line.LineInput.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "sales-order.update-line", {
      path: "/sales-orders/:id/update-line",
      payload: JsonApi.actionPayload({ lineId: Line.LineId, ...Line.LineUpdate.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "sales-order.remove-line", {
      path: "/sales-orders/:id/remove-line",
      payload: JsonApi.actionPayload({ lineId: Line.LineId, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "sales-order.reprice", {
      path: "/sales-orders/:id/reprice",
      payload: JsonApi.VersionPayload,
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "sales-order.confirm", {
      path: "/sales-orders/:id/confirm",
      payload: JsonApi.VersionPayload,
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "sales-order.place-hold", {
      path: "/sales-orders/:id/place-hold",
      payload: JsonApi.actionPayload({ reason: Line.Text, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "sales-order.release-hold", {
      path: "/sales-orders/:id/release-hold",
      payload: JsonApi.actionPayload({ holdId: SalesOrder.HoldId, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "sales-order.amend", {
      path: "/sales-orders/:id/amend",
      payload: JsonApi.actionPayload({ ...SalesOrder.AmendInput.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "sales-order.cancel", {
      path: "/sales-orders/:id/cancel",
      payload: JsonApi.actionPayload({ ...SalesOrder.CancelInput.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "sales-order.deliver", {
      path: "/sales-orders/:id/deliver",
      payload: JsonApi.actionPayload({ lines: Schema.Array(SalesOrder.LineQuantity), version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "sales-order.record-fulfilment", {
      path: "/sales-orders/:id/record-fulfilment",
      payload: JsonApi.actionPayload({ movements: Schema.Array(SalesOrder.Movement), version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "sales-order.close", {
      path: "/sales-orders/:id/close",
      payload: JsonApi.VersionPayload,
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "sales-order.reopen", {
      path: "/sales-orders/:id/reopen",
      payload: JsonApi.VersionPayload,
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "sales-order.record-payment", {
      path: "/sales-orders/:id/record-payment",
      payload: JsonApi.actionPayload({ status: SalesOrder.PaymentStatus, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "sales-order.archive", {
      path: "/sales-orders/:id/archive",
      payload: JsonApi.VersionPayload,
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "sales-order.restore", {
      path: "/sales-orders/:id/restore",
      payload: JsonApi.VersionPayload,
      success: OrderDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `Invoicing`. */
export const InvoicingGroup = Group.make("sales-invoicing")
  .add(
    Endpoint.action(OrderResource, "invoicing.invoiceable", {
      path: "/sales-orders/:id/invoiceable",
      success: JsonApi.actionPayload({ charges: Schema.Array(SalesOrder.Charge) }),
      error: JsonApi.NotFound,
    }),
    Endpoint.action(OrderResource, "invoicing.request", {
      path: "/sales-orders/:id/request-invoice",
      payload: JsonApi.actionPayload({
        lines: Schema.optionalKey(Schema.Array(SalesOrder.LineQuantity)),
        version,
      }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "invoicing.complete-milestone", {
      path: "/sales-orders/:id/complete-milestone",
      payload: JsonApi.actionPayload({ milestoneId: SalesOrder.MilestoneId, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "invoicing.record-invoiced", {
      path: "/sales-orders/:id/record-invoiced",
      payload: JsonApi.actionPayload({
        requestId: SalesOrder.InvoiceRequestId,
        reference: Line.Text,
        version,
      }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "invoicing.withdraw", {
      path: "/sales-orders/:id/withdraw-invoice",
      payload: JsonApi.actionPayload({ requestId: SalesOrder.InvoiceRequestId, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OrderResource, "invoicing.record-credited", {
      path: "/sales-orders/:id/record-credited",
      payload: JsonApi.actionPayload({ ...Invoicing.CreditInput.fields, version }),
      success: OrderDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `SalesReturns`. */
export const ReturnGroup = Group.make("sales-returns")
  .add(
    Endpoint.create(ReturnResource, {
      identifier: "sales-return.request",
      payload: JsonApi.createPayload("sales-returns", SalesReturn.RequestInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(ReturnResource, { identifier: "sales-return.get", error: JsonApi.NotFound }),
    Endpoint.list(ReturnResource, {
      identifier: "sales-return.list",
      query: returnsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.action(ReturnResource, "sales-return.approve", {
      path: "/sales-returns/:id/approve",
      payload: JsonApi.VersionPayload,
      success: ReturnDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ReturnResource, "sales-return.reject", {
      path: "/sales-returns/:id/reject",
      payload: JsonApi.actionPayload({ reason: Schema.optionalKey(Line.Text), version }),
      success: ReturnDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ReturnResource, "sales-return.receive", {
      path: "/sales-returns/:id/receive",
      payload: JsonApi.actionPayload({ ...SalesReturn.ReceiveInput.fields, version }),
      success: ReturnDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ReturnResource, "sales-return.complete", {
      path: "/sales-returns/:id/complete",
      payload: JsonApi.actionPayload({ ...SalesReturn.CompleteInput.fields, version }),
      success: ReturnDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every query of `SalesDocuments`. */
export const SalesDocumentGroup = Group.make("sales-documents")
  .add(
    Endpoint.action(QuotationResource, "quotation.document", {
      path: "/quotations/:id/document",
      payload: JsonApi.actionPayload(Printed.WriteOptions.fields),
      success: JsonApi.actionPayload(PrintedQuotation.schema.fields),
      error: [JsonApi.NotFound, JsonApi.ValidationError],
    }),
    Endpoint.action(OrderResource, "sales-order.document", {
      path: "/sales-orders/:id/document",
      payload: JsonApi.actionPayload(Printed.WriteOptions.fields),
      success: JsonApi.actionPayload(PrintedOrder.schema.fields),
      error: [JsonApi.NotFound, JsonApi.ValidationError],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every query of `SalesReports`. */
export const ReportGroup = Group.make("sales-reports")
  .add(
    Endpoint.collectionAction(OrderResource, "bookings.query", {
      path: "/sales-orders/bookings",
      payload: Schema.Struct({ meta: Report.requestOf(SalesReports.Bookings) }),
      success: Schema.Struct({ meta: Api.page(Report.rowOf(SalesReports.Bookings)) }),
      error: JsonApi.ValidationError,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const quotationDocument = Effect.map((quotation: Quotation.Quotation) =>
  Handlers.data(quotationOf(quotation)),
);
const orderDocument = Effect.map((order: SalesOrder.SalesOrder) => Handlers.data(orderOf(order)));
const returnDocument = Effect.map((each: SalesReturn.SalesReturn) => Handlers.data(returnOf(each)));

/**
 * The handlers of {@link QuotationGroup}, over `Quotations`. The host
 * implements the group in its own API with them, as it does each group here
 * with its own.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as SalesHttpApi from "@thomasfosterau/effect-biz/sales/HttpApi";
 *
 * // The host's API: its other groups, then the parts of sales it uses.
 * const HostApi = HttpApi.make("host")
 *   .add(SalesHttpApi.QuotationGroup)
 *   .add(SalesHttpApi.OrderGroup);
 *
 * // Give them the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const QuotationsLive = HttpApiBuilder.group(HostApi, "quotations", (handlers) =>
 *   handlers.handleAll(SalesHttpApi.quotationHandlers),
 * );
 * export const OrdersLive = HttpApiBuilder.group(HostApi, "sales-orders", (handlers) =>
 *   handlers.handleAll(SalesHttpApi.orderHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/quotations/{id}/accept"]?.post?.operationId); // "quotations.quotation.accept"
 * ```
 */
export const quotationHandlers: JsonApi.HandlersOf<
  typeof QuotationGroup,
  Quotations.Quotations | Api.CallerServices
> = {
  "quotation.create": ({ payload }) =>
    Internal.withQuotations((quotations) => quotations.create(payload.data.attributes)).pipe(
      quotationDocument,
    ),
  "quotation.get": ({ params }) =>
    Internal.withQuotations((quotations) => quotations.get(params.id)).pipe(quotationDocument),
  "quotation.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListQuotations, query);
      const page = yield* Internal.findQuotations({ ...request, holding: Internal.aboutOf(query) });

      return JsonApi.collectionOf(
        page,
        quotationOf,
        "/quotations",
        JsonApiQuery.canonicalPairs(quotationsQuery)(query),
      );
    }),
  "quotation.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withQuotations((quotations) =>
        quotations.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(quotationDocument),
  "quotation.add-line": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) =>
      quotations.addLine(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(quotationDocument),
  "quotation.update-line": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) =>
      quotations.updateLine(
        params.id,
        meta.lineId,
        Struct.omit(meta, ["lineId", "version"]),
        meta.version,
      ),
    ).pipe(quotationDocument),
  "quotation.remove-line": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) =>
      quotations.removeLine(params.id, meta.lineId, meta.version),
    ).pipe(quotationDocument),
  "quotation.reprice": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) => quotations.reprice(params.id, meta.version)).pipe(
      quotationDocument,
    ),
  "quotation.send": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) => quotations.send(params.id, meta.version)).pipe(
      quotationDocument,
    ),
  "quotation.accept": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) => quotations.accept(params.id, meta.version)).pipe(
      quotationDocument,
    ),
  "quotation.decline": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) =>
      quotations.decline(params.id, meta.reason, meta.version),
    ).pipe(quotationDocument),
  "quotation.revise": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) => quotations.revise(params.id, meta.version)).pipe(
      quotationDocument,
    ),
  "quotation.archive": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) => quotations.archive(params.id, meta.version)).pipe(
      quotationDocument,
    ),
  "quotation.restore": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) => quotations.restore(params.id, meta.version)).pipe(
      quotationDocument,
    ),
  "quotation.expire-due": () =>
    Effect.map(
      Internal.withQuotations(({ expireDue }) => expireDue),
      (expired) => ({ meta: { expired } }),
    ),
};

/** The handlers of {@link OrderGroup}, over `SalesOrders`. */
export const orderHandlers: JsonApi.HandlersOf<
  typeof OrderGroup,
  SalesOrders.SalesOrders | Api.CallerServices
> = {
  "sales-order.create": ({ payload }) =>
    Internal.withOrders((orders) => orders.create(payload.data.attributes)).pipe(orderDocument),
  "sales-order.create-from-quotation": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.createFromQuotation(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(orderDocument),
  "sales-order.carry-over": ({ payload: { meta } }) =>
    Internal.withOrders((orders) => orders.carryOver(meta)).pipe(orderDocument),
  "sales-order.get": ({ params }) =>
    Internal.withOrders((orders) => orders.get(params.id)).pipe(orderDocument),
  "sales-order.list": ({ query }) =>
    Effect.gen(function* () {
      const { quotationId, formerNumber } = query;
      const request = yield* JsonApi.toListRequest(Internal.ListOrders, query);
      const page = yield* Internal.findOrders({
        ...request,
        holding: {
          ...Internal.aboutOf(query),
          ...(quotationId !== undefined && { quotationIds: [quotationId] }),
          ...(formerNumber !== undefined && { formerNumbers: [formerNumber] }),
        },
      });

      return JsonApi.collectionOf(
        page,
        orderOf,
        "/sales-orders",
        JsonApiQuery.canonicalPairs(ordersQuery)(query),
      );
    }),
  "sales-order.book": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListOrders, query);
      const page = yield* Internal.findOrderBook({ ...request, holding: Internal.aboutOf(query) });

      return JsonApi.collectionOf(
        page,
        entryOf,
        "/order-book-entries",
        JsonApiQuery.canonicalPairs(bookQuery)(query),
      );
    }),
  "sales-order.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withOrders((orders) => orders.update(params.id, data.attributes, data.meta.version)),
    ).pipe(orderDocument),
  "sales-order.add-line": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.addLine(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(orderDocument),
  "sales-order.update-line": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.updateLine(
        params.id,
        meta.lineId,
        Struct.omit(meta, ["lineId", "version"]),
        meta.version,
      ),
    ).pipe(orderDocument),
  "sales-order.remove-line": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.removeLine(params.id, meta.lineId, meta.version)).pipe(
      orderDocument,
    ),
  "sales-order.reprice": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.reprice(params.id, meta.version)).pipe(orderDocument),
  "sales-order.confirm": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.confirm(params.id, meta.version)).pipe(orderDocument),
  "sales-order.place-hold": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.placeHold(params.id, meta.reason, meta.version)).pipe(
      orderDocument,
    ),
  "sales-order.release-hold": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.releaseHold(params.id, meta.holdId, meta.version)).pipe(
      orderDocument,
    ),
  "sales-order.amend": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.amend(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(orderDocument),
  "sales-order.cancel": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.cancel(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(orderDocument),
  "sales-order.deliver": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.deliver(params.id, meta.lines, meta.version)).pipe(
      orderDocument,
    ),
  "sales-order.record-fulfilment": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.recordFulfilment(params.id, meta.movements, meta.version),
    ).pipe(orderDocument),
  "sales-order.close": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.close(params.id, meta.version)).pipe(orderDocument),
  "sales-order.reopen": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.reopen(params.id, meta.version)).pipe(orderDocument),
  "sales-order.record-payment": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.recordPayment(params.id, meta.status, meta.version),
    ).pipe(orderDocument),
  "sales-order.archive": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.archive(params.id, meta.version)).pipe(orderDocument),
  "sales-order.restore": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.restore(params.id, meta.version)).pipe(orderDocument),
};

/** The handlers of {@link InvoicingGroup}, over `Invoicing`. */
export const invoicingHandlers: JsonApi.HandlersOf<
  typeof InvoicingGroup,
  Invoicing.Invoicing | Api.CallerServices
> = {
  "invoicing.invoiceable": ({ params }) =>
    Effect.map(
      Internal.withInvoicing((invoicing) => invoicing.invoiceable(params.id)),
      (charges) => ({ meta: { charges } }),
    ),
  "invoicing.request": ({ params, payload: { meta } }) =>
    Internal.withInvoicing((invoicing) =>
      invoicing.request(params.id, meta.lines, meta.version),
    ).pipe(orderDocument),
  "invoicing.complete-milestone": ({ params, payload: { meta } }) =>
    Internal.withInvoicing((invoicing) =>
      invoicing.completeMilestone(params.id, meta.milestoneId, meta.version),
    ).pipe(orderDocument),
  "invoicing.record-invoiced": ({ params, payload: { meta } }) =>
    Internal.withInvoicing((invoicing) =>
      invoicing.recordInvoiced(params.id, meta.requestId, meta.reference, meta.version),
    ).pipe(orderDocument),
  "invoicing.withdraw": ({ params, payload: { meta } }) =>
    Internal.withInvoicing((invoicing) =>
      invoicing.withdraw(params.id, meta.requestId, meta.version),
    ).pipe(orderDocument),
  "invoicing.record-credited": ({ params, payload: { meta } }) =>
    Internal.withInvoicing((invoicing) =>
      invoicing.recordCredited(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(orderDocument),
};

/** The handlers of {@link ReturnGroup}, over `SalesReturns`. */
export const returnHandlers: JsonApi.HandlersOf<
  typeof ReturnGroup,
  SalesReturns.SalesReturns | Api.CallerServices
> = {
  "sales-return.request": ({ payload }) =>
    Internal.withReturns((returns) => returns.request(payload.data.attributes)).pipe(
      returnDocument,
    ),
  "sales-return.get": ({ params }) =>
    Internal.withReturns((returns) => returns.get(params.id)).pipe(returnDocument),
  "sales-return.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListReturns, query);
      const page = yield* Internal.withReturns((returns) =>
        returns.find(request.query, request.page),
      );

      return JsonApi.collectionOf(
        page,
        returnOf,
        "/sales-returns",
        JsonApiQuery.canonicalPairs(returnsQuery)(query),
      );
    }),
  "sales-return.approve": ({ params, payload: { meta } }) =>
    Internal.withReturns((returns) => returns.approve(params.id, meta.version)).pipe(
      returnDocument,
    ),
  "sales-return.reject": ({ params, payload: { meta } }) =>
    Internal.withReturns((returns) => returns.reject(params.id, meta.reason, meta.version)).pipe(
      returnDocument,
    ),
  "sales-return.receive": ({ params, payload: { meta } }) =>
    Internal.withReturns((returns) =>
      returns.receive(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(returnDocument),
  "sales-return.complete": ({ params, payload: { meta } }) =>
    Internal.withReturns((returns) =>
      returns.complete(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(returnDocument),
};

/** The handlers of {@link SalesDocumentGroup}, over `SalesDocuments`. */
export const documentHandlers: JsonApi.HandlersOf<
  typeof SalesDocumentGroup,
  SalesDocuments.SalesDocuments | Api.CallerServices
> = {
  "quotation.document": ({ params, payload }) =>
    Effect.map(
      Internal.withSalesDocuments((documents) => documents.quotation(params.id, payload.meta)),
      (meta) => ({ meta }),
    ),
  "sales-order.document": ({ params, payload }) =>
    Effect.map(
      Internal.withSalesDocuments((documents) => documents.order(params.id, payload.meta)),
      (meta) => ({ meta }),
    ),
};

/** The handlers of {@link ReportGroup}, over `SalesReports`. */
export const reportHandlers: JsonApi.HandlersOf<
  typeof ReportGroup,
  SalesReports.SalesReports | Api.CallerServices
> = {
  "bookings.query": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withReports((reports) => reports.bookings(meta)),
      (answer) => ({ meta: answer }),
    ),
};
