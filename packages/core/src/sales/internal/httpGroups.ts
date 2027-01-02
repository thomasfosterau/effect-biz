/**
 * Sales' JSON:API groups, without their handlers: what a client shares
 * with the host.
 * A browser loads it, so nothing here may need a service.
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
import { Bookings } from "../Bookings.js";
import * as Printed from "../../Document.js";
import * as JsonApi from "../../JsonApi.js";
import * as Party from "../../party/Party.js";
import * as Report from "../../Report.js";
import * as Fields from "./fields.js";
import * as Line from "../Line.js";
import * as Quotation from "../Quotation.js";
import { QuotationDocument as PrintedQuotation } from "../QuotationDocument.js";
import * as SalesOrder from "../SalesOrder.js";
import { SalesOrderDocument as PrintedOrder } from "../SalesOrderDocument.js";
import * as SalesReturn from "../SalesReturn.js";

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

const { fields: entryFields } = SalesOrder.BookEntry;

const EntryResource = Resource.make("order-book-entries", {
  /** The order's id. */
  id: SalesOrder.SalesOrderId,
  attributes: {
    ...Struct.omit(entryFields, ["orderId"]),
    customerId: entryFields.customerId.pipe(equality),
    status: SalesOrder.Status.pipe(equality),
  },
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

export const quotationsQuery = JsonApiQuery.schema(QuotationResource, {
  filter: true,
  sort: ["number", "pricedOn", "validUntil"],
  page: JsonApi.page,
  parameters: aboutParameters,
});

export const ordersQuery = JsonApiQuery.schema(OrderResource, {
  filter: true,
  sort: ["number", "pricedOn"],
  page: JsonApi.page,
  parameters: { ...aboutParameters, quotationId: Schema.optionalKey(Quotation.QuotationId) },
});

export const bookQuery = JsonApiQuery.schema(EntryResource, {
  filter: true,
  sort: ["number"],
  page: JsonApi.page,
  parameters: Struct.pick(aboutParameters, ["partyId", "salesRepId"]),
});

export const returnsQuery = JsonApiQuery.schema(ReturnResource, {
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
      payload: JsonApi.actionPayload({ ...SalesOrder.CreditInput.fields, version }),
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
      payload: Schema.Struct({ meta: Report.requestOf(Bookings) }),
      success: Schema.Struct({ meta: Api.page(Report.rowOf(Bookings)) }),
      error: JsonApi.ValidationError,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every group of sales in one API, for a client of all of it. */
export const SalesApi: HttpApi.HttpApi<
  "sales",
  | typeof InvoicingGroup
  | typeof OrderGroup
  | typeof QuotationGroup
  | typeof ReportGroup
  | typeof ReturnGroup
  | typeof SalesDocumentGroup
> = HttpApi.make("sales")
  .add(QuotationGroup)
  .add(OrderGroup)
  .add(InvoicingGroup)
  .add(ReturnGroup)
  .add(ReportGroup)
  .add(SalesDocumentGroup);
