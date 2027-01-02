/**
 * Payables, payees' accounts and payment batches over JSON:API.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link payableHandlers} for an example.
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
import * as JsonApi from "../JsonApi.js";
import * as Ageing from "./Ageing.js";
import * as BankFiles from "./BankFiles.js";
import * as Internal from "./internal/api.js";
import * as Payable from "./Payable.js";
import type * as Payables from "./Payables.js";
import * as PaymentBatch from "./PaymentBatch.js";
import type * as PaymentBatches from "./PaymentBatches.js";
import * as PayeeAccount from "./PayeeAccount.js";
import type * as PayeeAccounts from "./PayeeAccounts.js";

const equality = Filter.able(["eq", "in"]);
const range = Filter.able(["gt", "gte", "lt", "lte"]);

const { fields } = Payable.Payable;

const PayableResource = Resource.make("payables", {
  id: Payable.PayableId,
  attributes: {
    ...Struct.omit(fields, ["id", "audit"]),
    companyId: fields.companyId.pipe(equality),
    payeeId: fields.payeeId.pipe(equality),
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

const resourceOf = (each: Payable.Payable) => ({
  type: "payables" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const PayableDocument = [
  MediaType.asJsonApi(PayableResource.document().annotate({ identifier: "PayableDocument" }), 200),
] as const;

const { version } = JsonApi.VersionPayload.fields.meta.fields;

const payablesQuery = JsonApiQuery.schema(PayableResource, {
  filter: true,
  sort: ["date", "dueOn"],
  page: JsonApi.page,
});

const changeErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
] as const;

const PayeeAccountResource = Resource.make("payee-accounts", {
  id: PayeeAccount.PayeeAccountId,
  attributes: {
    ...Struct.omit(PayeeAccount.PayeeAccount.fields, ["id", "audit"]),
    companyId: PayeeAccount.PayeeAccount.fields.companyId.pipe(equality),
    payeeId: PayeeAccount.PayeeAccount.fields.payeeId.pipe(equality),
    currency: PayeeAccount.PayeeAccount.fields.currency.pipe(equality),
    status: PayeeAccount.PayeeAccount.fields.status.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const accountResourceOf = (each: PayeeAccount.PayeeAccount) => ({
  type: "payee-accounts" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const PayeeAccountDocument = [
  MediaType.asJsonApi(
    PayeeAccountResource.document().annotate({ identifier: "PayeeAccountDocument" }),
    200,
  ),
] as const;

const accountsQuery = JsonApiQuery.schema(PayeeAccountResource, {
  filter: true,
  sort: ["currency"],
  page: JsonApi.page,
});

const accountErrors = [...changeErrors, JsonApi.BusinessRuleViolation] as const;

const batch = PaymentBatch.PaymentBatch.fields;

const PaymentBatchResource = Resource.make("payment-batches", {
  id: Payable.PaymentBatchId,
  attributes: {
    ...Struct.omit(batch, ["id", "audit"]),
    companyId: batch.companyId.pipe(equality),
    number: batch.number.pipe(equality),
    currency: batch.currency.pipe(equality),
    status: batch.status.pipe(equality),
    payOn: batch.payOn.pipe(range),
  },
  meta: JsonApi.Meta,
});

const batchResourceOf = (each: PaymentBatch.PaymentBatch) => ({
  type: "payment-batches" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const PaymentBatchDocument = [
  MediaType.asJsonApi(
    PaymentBatchResource.document().annotate({ identifier: "PaymentBatchDocument" }),
    200,
  ),
] as const;

const batchesQuery = JsonApiQuery.schema(PaymentBatchResource, {
  filter: true,
  sort: ["number", "payOn"],
  page: JsonApi.page,
});

const batchAction = <const Name extends string, Input extends Schema.Struct.Fields>(
  name: Name,
  input: Input,
) =>
  Endpoint.action(PaymentBatchResource, `payment-batch.${name}`, {
    path: `/payment-batches/:id/${name}`,
    payload: JsonApi.actionPayload({ ...input, version }),
    success: PaymentBatchDocument,
    error: accountErrors,
  });

/** The commands and queries of `Payables`, `PayeeAccounts` and `PaymentBatches`. */
export const PayableGroup = Group.make("payables")
  .add(
    Endpoint.get(PayableResource, { identifier: "payable.get", error: JsonApi.NotFound }),
    Endpoint.list(PayableResource, {
      identifier: "payable.list",
      query: payablesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.action(PayableResource, "payable.hold", {
      path: "/payables/:id/hold",
      payload: JsonApi.actionPayload({ reason: Schema.optionalKey(Payable.Text), version }),
      success: PayableDocument,
      error: changeErrors,
    }),
    Endpoint.action(PayableResource, "payable.release", {
      path: "/payables/:id/release",
      payload: JsonApi.VersionPayload,
      success: PayableDocument,
      error: changeErrors,
    }),
    Endpoint.collectionAction(PayableResource, "payable.ageing", {
      path: "/payables/ageing",
      payload: JsonApi.actionPayload(Ageing.AgeingInput.fields),
      success: JsonApi.actionPayload(Ageing.Ageing.fields),
      error: [JsonApi.NotFound, JsonApi.ValidationError, JsonApi.BusinessRuleViolation],
    }),
    Endpoint.create(PayeeAccountResource, {
      identifier: "payee-account.add",
      payload: JsonApi.createPayload("payee-accounts", PayeeAccount.AddInput),
      idempotency: true,
      error: accountErrors,
    }),
    Endpoint.get(PayeeAccountResource, {
      identifier: "payee-account.get",
      error: JsonApi.NotFound,
    }),
    Endpoint.list(PayeeAccountResource, {
      identifier: "payee-account.list",
      query: accountsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.action(PayeeAccountResource, "payee-account.verify", {
      path: "/payee-accounts/:id/verify",
      payload: JsonApi.VersionPayload,
      success: PayeeAccountDocument,
      error: accountErrors,
    }),
    Endpoint.action(PayeeAccountResource, "payee-account.retire", {
      path: "/payee-accounts/:id/retire",
      payload: JsonApi.VersionPayload,
      success: PayeeAccountDocument,
      error: accountErrors,
    }),
    Endpoint.action(PayeeAccountResource, "payee-account.reveal", {
      path: "/payee-accounts/:id/reveal",
      payload: JsonApi.actionPayload({}),
      success: JsonApi.actionPayload({ details: Schema.RedactedFromValue(PayeeAccount.Details) }),
      error: changeErrors,
    }),
    Endpoint.create(PaymentBatchResource, {
      identifier: "payment-batch.create",
      payload: JsonApi.createPayload("payment-batches", PaymentBatch.CreateInput),
      idempotency: true,
      error: accountErrors,
    }),
    Endpoint.get(PaymentBatchResource, {
      identifier: "payment-batch.get",
      error: JsonApi.NotFound,
    }),
    Endpoint.list(PaymentBatchResource, {
      identifier: "payment-batch.list",
      query: batchesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(PaymentBatchResource, {
      identifier: "payment-batch.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("payment-batches"),
          id: Payable.PaymentBatchId,
          attributes: PaymentBatch.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: accountErrors,
    }),
    batchAction("submit", { comment: Schema.optionalKey(Payable.Text) }),
    batchAction("revise", {}),
    batchAction("cancel", {}),
    Endpoint.action(PaymentBatchResource, "payment-batch.export", {
      path: "/payment-batches/:id/export",
      payload: JsonApi.VersionPayload,
      success: JsonApi.actionPayload(BankFiles.BankFile.fields),
      error: accountErrors,
    }),
    batchAction("confirm", PaymentBatch.ConfirmInput.fields),
    batchAction("return-payment", PaymentBatch.ReturnInput.fields),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const document = Effect.map((each: Payable.Payable) => Handlers.data(resourceOf(each)));

const accountDocument = Effect.map((each: PayeeAccount.PayeeAccount) =>
  Handlers.data(accountResourceOf(each)),
);

const batchDocument = Effect.map((each: PaymentBatch.PaymentBatch) =>
  Handlers.data(batchResourceOf(each)),
);

/**
 * The handlers of {@link PayableGroup}, for the host to implement the group
 * with in its own API.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as PayablesHttpApi from "@thomasfosterau/effect-biz/payables/HttpApi";
 *
 * const HostApi = HttpApi.make("host").add(PayablesHttpApi.PayableGroup);
 *
 * // Give them the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const PayablesLive = HttpApiBuilder.group(HostApi, "payables", (handlers) =>
 *   handlers.handleAll(PayablesHttpApi.payableHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/payables/{id}/hold"]?.post?.operationId); // "payables.payable.hold"
 * ```
 */
export const payableHandlers: JsonApi.HandlersOf<
  typeof PayableGroup,
  | Payables.Payables
  | PayeeAccounts.PayeeAccounts
  | PaymentBatches.PaymentBatches
  | Api.CallerServices
> = {
  "payable.get": ({ params }) =>
    Internal.withPayables((payables) => payables.get(params.id)).pipe(document),
  "payable.list": ({ query }) =>
    Effect.gen(function* () {
      const page = yield* Internal.findPayables(
        yield* JsonApi.toListRequest(Internal.ListPayables, query),
      );

      return JsonApi.collectionOf(
        page,
        resourceOf,
        "/payables",
        JsonApiQuery.canonicalPairs(payablesQuery)(query),
      );
    }),
  "payable.hold": ({ params, payload: { meta } }) =>
    Internal.withPayables((payables) => payables.hold(params.id, meta.reason, meta.version)).pipe(
      document,
    ),
  "payable.release": ({ params, payload: { meta } }) =>
    Internal.withPayables((payables) => payables.release(params.id, meta.version)).pipe(document),
  "payable.ageing": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withPayables((payables) => payables.ageing(meta)),
      (answer) => ({ meta: answer }),
    ),
  "payee-account.add": ({ payload }) =>
    Internal.withPayeeAccounts((accounts) => accounts.add(payload.data.attributes)).pipe(
      accountDocument,
    ),
  "payee-account.get": ({ params }) =>
    Internal.withPayeeAccounts((accounts) => accounts.get(params.id)).pipe(accountDocument),
  "payee-account.list": ({ query }) =>
    Effect.gen(function* () {
      const page = yield* Internal.findPayeeAccounts(
        yield* JsonApi.toListRequest(Internal.ListPayeeAccounts, query),
      );

      return JsonApi.collectionOf(
        page,
        accountResourceOf,
        "/payee-accounts",
        JsonApiQuery.canonicalPairs(accountsQuery)(query),
      );
    }),
  "payee-account.verify": ({ params, payload: { meta } }) =>
    Internal.withPayeeAccounts((accounts) => accounts.verify(params.id, meta.version)).pipe(
      accountDocument,
    ),
  "payee-account.retire": ({ params, payload: { meta } }) =>
    Internal.withPayeeAccounts((accounts) => accounts.retire(params.id, meta.version)).pipe(
      accountDocument,
    ),
  "payee-account.reveal": ({ params }) =>
    Effect.map(
      Internal.withPayeeAccounts((accounts) => accounts.reveal(params.id)),
      (details) => ({ meta: { details } }),
    ),
  "payment-batch.create": ({ payload }) =>
    Internal.withPaymentBatches((batches) => batches.create(payload.data.attributes)).pipe(
      batchDocument,
    ),
  "payment-batch.get": ({ params }) =>
    Internal.withPaymentBatches((batches) => batches.get(params.id)).pipe(batchDocument),
  "payment-batch.list": ({ query }) =>
    Effect.gen(function* () {
      const page = yield* Internal.findPaymentBatches(
        yield* JsonApi.toListRequest(Internal.ListPaymentBatches, query),
      );

      return JsonApi.collectionOf(
        page,
        batchResourceOf,
        "/payment-batches",
        JsonApiQuery.canonicalPairs(batchesQuery)(query),
      );
    }),
  "payment-batch.update": ({ params, payload: { data } }) =>
    Internal.withPaymentBatches((batches) =>
      batches.update(params.id, data.attributes, data.meta.version),
    ).pipe(batchDocument),
  "payment-batch.submit": ({ params, payload: { meta } }) =>
    Internal.withPaymentBatches((batches) =>
      batches.submit(params.id, meta.comment, meta.version),
    ).pipe(batchDocument),
  "payment-batch.revise": ({ params, payload: { meta } }) =>
    Internal.withPaymentBatches((batches) => batches.revise(params.id, meta.version)).pipe(
      batchDocument,
    ),
  "payment-batch.cancel": ({ params, payload: { meta } }) =>
    Internal.withPaymentBatches((batches) => batches.cancel(params.id, meta.version)).pipe(
      batchDocument,
    ),
  "payment-batch.export": ({ params, payload: { meta } }) =>
    Effect.map(
      Internal.withPaymentBatches((batches) => batches.export(params.id, meta.version)),
      (file) => ({ meta: file }),
    ),
  "payment-batch.confirm": ({
    params,
    payload: {
      meta: { version: read, ...input },
    },
  }) =>
    Internal.withPaymentBatches((batches) => batches.confirm(params.id, input, read)).pipe(
      batchDocument,
    ),
  "payment-batch.return-payment": ({
    params,
    payload: {
      meta: { version: read, ...input },
    },
  }) =>
    Internal.withPaymentBatches((batches) => batches.returnPayment(params.id, input, read)).pipe(
      batchDocument,
    ),
};
