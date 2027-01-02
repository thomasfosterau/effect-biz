/**
 * Receivables, their allocations and customers' payments over JSON:API.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link receivableHandlers} for an example.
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
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as JsonApi from "../JsonApi.js";
import * as Ageing from "./Ageing.js";
import * as Allocation from "./Allocation.js";
import type * as Allocations from "./Allocations.js";
import * as CustomerPayment from "./CustomerPayment.js";
import type * as CustomerPayments from "./CustomerPayments.js";
import * as Internal from "./internal/api.js";
import * as Receivable from "./Receivable.js";
import * as Statement from "./Statement.js";
import type * as Receivables from "./Receivables.js";

const equality = Filter.able(["eq", "in"]);
const range = Filter.able(["gt", "gte", "lt", "lte"]);

const { fields } = Receivable.Receivable;
const { fields: allocationFields } = Allocation.Allocation;
const { fields: paymentFields } = CustomerPayment.CustomerPayment;

const ReceivableResource = Resource.make("receivables", {
  id: Receivable.ReceivableId,
  attributes: {
    ...Struct.omit(fields, ["id", "audit"]),
    companyId: fields.companyId.pipe(equality),
    customerId: fields.customerId.pipe(equality),
    kind: fields.kind.pipe(equality),
    entityKind: fields.entityKind.pipe(equality),
    entityId: fields.entityId.pipe(equality),
    currency: fields.currency.pipe(equality),
    status: fields.status.pipe(equality),
    date: fields.date.pipe(range),
    dueOn: fields.dueOn.pipe(range),
  },
  meta: JsonApi.Meta,
});

const receivableOf = (each: Receivable.Receivable) => ({
  type: "receivables" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const AllocationResource = Resource.make("allocations", {
  id: Allocation.AllocationId,
  attributes: {
    ...Struct.omit(allocationFields, ["id", "audit"]),
    companyId: allocationFields.companyId.pipe(equality),
    owedId: allocationFields.owedId.pipe(equality),
    creditId: allocationFields.creditId.pipe(equality),
    status: allocationFields.status.pipe(equality),
    on: allocationFields.on.pipe(range),
  },
  meta: JsonApi.Meta,
});

const allocationOf = (each: Allocation.Allocation) => ({
  type: "allocations" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const AllocationDocument = [
  MediaType.asJsonApi(
    AllocationResource.document().annotate({ identifier: "AllocationDocument" }),
    200,
  ),
] as const;

const CustomerPaymentResource = Resource.make("customer-payments", {
  id: CustomerPayment.CustomerPaymentId,
  attributes: {
    ...Struct.omit(paymentFields, ["id", "audit"]),
    companyId: paymentFields.companyId.pipe(equality),
    customerId: paymentFields.customerId.pipe(equality),
    kind: paymentFields.kind.pipe(equality),
    currency: paymentFields.currency.pipe(equality),
    method: paymentFields.method.pipe(equality),
    status: paymentFields.status.pipe(equality),
    date: paymentFields.date.pipe(range),
  },
  meta: JsonApi.Meta,
});

const paymentOf = (each: CustomerPayment.CustomerPayment) => ({
  type: "customer-payments" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const CustomerPaymentDocument = [
  MediaType.asJsonApi(
    CustomerPaymentResource.document().annotate({ identifier: "CustomerPaymentDocument" }),
    200,
  ),
] as const;

const { version } = JsonApi.VersionPayload.fields.meta.fields;

const receivablesQuery = JsonApiQuery.schema(ReceivableResource, {
  filter: true,
  sort: ["date", "dueOn"],
  page: JsonApi.page,
});

const allocationsQuery = JsonApiQuery.schema(AllocationResource, {
  filter: true,
  sort: ["on"],
  page: JsonApi.page,
});

const paymentsQuery = JsonApiQuery.schema(CustomerPaymentResource, {
  filter: true,
  sort: ["date"],
  page: JsonApi.page,
});

const ruleErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

/** Every command and query of `Receivables`, `Allocations` and `CustomerPayments`. */
export const ReceivableGroup = Group.make("receivables")
  .add(
    Endpoint.get(ReceivableResource, { identifier: "receivable.get", error: JsonApi.NotFound }),
    Endpoint.list(ReceivableResource, {
      identifier: "receivable.list",
      query: receivablesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.collectionAction(ReceivableResource, "receivable.ageing", {
      path: "/receivables/ageing",
      payload: JsonApi.actionPayload(Ageing.AgeingInput.fields),
      success: JsonApi.actionPayload(Ageing.Ageing.fields),
      error: [JsonApi.NotFound, JsonApi.ValidationError, JsonApi.BusinessRuleViolation],
    }),
    Endpoint.collectionAction(ReceivableResource, "receivable.statement", {
      path: "/receivables/statement",
      payload: JsonApi.actionPayload(Statement.StatementInput.fields),
      success: JsonApi.actionPayload(Statement.Statement.fields),
      error: [JsonApi.NotFound, JsonApi.ValidationError, JsonApi.BusinessRuleViolation],
    }),
    Endpoint.create(AllocationResource, {
      identifier: "allocation.create",
      payload: JsonApi.createPayload("allocations", Allocation.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(AllocationResource, { identifier: "allocation.get", error: JsonApi.NotFound }),
    Endpoint.list(AllocationResource, {
      identifier: "allocation.list",
      query: allocationsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.action(AllocationResource, "allocation.undo", {
      path: "/allocations/:id/undo",
      payload: JsonApi.actionPayload({ ...Allocation.UndoInput.fields, version }),
      success: AllocationDocument,
      error: ruleErrors,
    }),
    Endpoint.create(CustomerPaymentResource, {
      identifier: "customer-payment.record",
      payload: JsonApi.createPayload("customer-payments", CustomerPayment.RecordInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(CustomerPaymentResource, "customer-payment.refund", {
      path: "/customer-payments/refunds",
      payload: JsonApi.actionPayload(CustomerPayment.RecordInput.fields),
      success: CustomerPaymentDocument,
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(CustomerPaymentResource, {
      identifier: "customer-payment.get",
      error: JsonApi.NotFound,
    }),
    Endpoint.list(CustomerPaymentResource, {
      identifier: "customer-payment.list",
      query: paymentsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.action(CustomerPaymentResource, "customer-payment.void", {
      path: "/customer-payments/:id/void",
      payload: JsonApi.actionPayload({ ...CustomerPayment.VoidInput.fields, version }),
      success: CustomerPaymentDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const receivableDocument = Effect.map((each: Receivable.Receivable) =>
  Handlers.data(receivableOf(each)),
);

const allocationDocument = Effect.map((each: Allocation.Allocation) =>
  Handlers.data(allocationOf(each)),
);

const paymentDocument = Effect.map((each: CustomerPayment.CustomerPayment) =>
  Handlers.data(paymentOf(each)),
);

/**
 * The handlers of {@link ReceivableGroup}, for the host to implement the group
 * with in its own API.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as ReceivablesHttpApi from "@thomasfosterau/effect-biz/receivables/HttpApi";
 *
 * const HostApi = HttpApi.make("host").add(ReceivablesHttpApi.ReceivableGroup);
 *
 * // Give them the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const ReceivablesLive = HttpApiBuilder.group(HostApi, "receivables", (handlers) =>
 *   handlers.handleAll(ReceivablesHttpApi.receivableHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/allocations/{id}/undo"]?.post?.operationId); // "receivables.allocation.undo"
 * ```
 */
export const receivableHandlers: JsonApi.HandlersOf<
  typeof ReceivableGroup,
  | Receivables.Receivables
  | Allocations.Allocations
  | CustomerPayments.CustomerPayments
  | Api.CallerServices
> = {
  "receivable.get": ({ params }) =>
    Internal.withReceivables((receivables) => receivables.get(params.id)).pipe(receivableDocument),
  "receivable.list": ({ query }) =>
    Effect.gen(function* () {
      const page = yield* Internal.findReceivables(
        yield* JsonApi.toListRequest(Internal.ListReceivables, query),
      );

      return JsonApi.collectionOf(
        page,
        receivableOf,
        "/receivables",
        JsonApiQuery.canonicalPairs(receivablesQuery)(query),
      );
    }),
  "receivable.ageing": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withReceivables((receivables) => receivables.ageing(meta)),
      (answer) => ({ meta: answer }),
    ),
  "receivable.statement": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withReceivables((receivables) => receivables.statement(meta)),
      (answer) => ({ meta: answer }),
    ),
  "allocation.create": ({ payload }) =>
    Internal.withAllocations((allocations) => allocations.create(payload.data.attributes)).pipe(
      allocationDocument,
    ),
  "allocation.get": ({ params }) =>
    Internal.withAllocations((allocations) => allocations.get(params.id)).pipe(allocationDocument),
  "allocation.list": ({ query }) =>
    Effect.gen(function* () {
      const page = yield* Internal.findAllocations(
        yield* JsonApi.toListRequest(Internal.ListAllocations, query),
      );

      return JsonApi.collectionOf(
        page,
        allocationOf,
        "/allocations",
        JsonApiQuery.canonicalPairs(allocationsQuery)(query),
      );
    }),
  "allocation.undo": ({ params, payload: { meta } }) =>
    Internal.withAllocations((allocations) =>
      allocations.undo(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(allocationDocument),
  "customer-payment.record": ({ payload }) =>
    Internal.withPayments((payments) => payments.record(payload.data.attributes)).pipe(
      paymentDocument,
    ),
  "customer-payment.refund": ({ payload: { meta } }) =>
    Internal.withPayments((payments) => payments.refund(meta)).pipe(paymentDocument),
  "customer-payment.get": ({ params }) =>
    Internal.withPayments((payments) => payments.get(params.id)).pipe(paymentDocument),
  "customer-payment.list": ({ query }) =>
    Effect.gen(function* () {
      const page = yield* Internal.findPayments(
        yield* JsonApi.toListRequest(Internal.ListCustomerPayments, query),
      );

      return JsonApi.collectionOf(
        page,
        paymentOf,
        "/customer-payments",
        JsonApiQuery.canonicalPairs(paymentsQuery)(query),
      );
    }),
  "customer-payment.void": ({ params, payload: { meta } }) =>
    Internal.withPayments((payments) =>
      payments.void(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(paymentDocument),
};
