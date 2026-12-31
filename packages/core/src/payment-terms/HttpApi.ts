/**
 * Payment terms over JSON:API: the terms themselves, and the schedule that
 * some come to for a document.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link termsHandlers} for an example.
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
import * as Internal from "./internal/api.js";
import * as PaymentTerm from "./PaymentTerm.js";
import * as PaymentTerms from "./PaymentTerms.js";

const equality = Filter.able(["eq", "in"]);

const { fields } = PaymentTerm.PaymentTerm;

const TermsResource = Resource.make("payment-terms", {
  id: PaymentTerm.PaymentTermId,
  attributes: {
    ...Struct.omit(fields, ["id", "audit"]),
    code: fields.code.pipe(equality),
    name: fields.name.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const resourceOf = (each: PaymentTerm.PaymentTerm) => ({
  type: "payment-terms" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const TermsDocument = [
  MediaType.asJsonApi(
    TermsResource.document().annotate({ identifier: "PaymentTermsDocument" }),
    200,
  ),
] as const;

const termsQuery = JsonApiQuery.schema(TermsResource, {
  filter: true,
  sort: ["code", "name"],
  page: JsonApi.page,
  parameters: { archivedState: JsonApi.listParameters.archivedState },
});

const changeErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
] as const;

/** The commands and queries of `PaymentTerms`. */
export const TermsGroup = Group.make("payment-terms")
  .add(
    Endpoint.create(TermsResource, {
      identifier: "terms.create",
      payload: JsonApi.createPayload("payment-terms", PaymentTerm.CreateInput),
      idempotency: true,
      error: [JsonApi.ValidationError, JsonApi.AlreadyExists, JsonApi.ConcurrencyConflict],
    }),
    Endpoint.get(TermsResource, { identifier: "terms.get", error: JsonApi.NotFound }),
    Endpoint.list(TermsResource, {
      identifier: "terms.list",
      query: termsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(TermsResource, {
      identifier: "terms.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("payment-terms"),
          id: PaymentTerm.PaymentTermId,
          attributes: PaymentTerm.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: changeErrors,
    }),
    Endpoint.action(TermsResource, "terms.archive", {
      path: "/payment-terms/:id/archive",
      payload: JsonApi.VersionPayload,
      success: TermsDocument,
      error: changeErrors,
    }),
    Endpoint.action(TermsResource, "terms.restore", {
      path: "/payment-terms/:id/restore",
      payload: JsonApi.VersionPayload,
      success: TermsDocument,
      error: changeErrors,
    }),
    Endpoint.collectionAction(TermsResource, "terms.schedule", {
      path: "/payment-terms/schedule",
      payload: JsonApi.actionPayload(PaymentTerms.ScheduleRequest.fields),
      success: JsonApi.actionPayload(PaymentTerm.Schedule.fields),
      error: [JsonApi.ValidationError, JsonApi.BusinessRuleViolation],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const document = Effect.map((each: PaymentTerm.PaymentTerm) => Handlers.data(resourceOf(each)));

/**
 * The handlers of {@link TermsGroup}, for the host to implement the group
 * with in its own API.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as PaymentTermsHttpApi from "@thomasfosterau/effect-biz/payment-terms/HttpApi";
 *
 * const HostApi = HttpApi.make("host").add(PaymentTermsHttpApi.TermsGroup);
 *
 * // Give them the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const TermsLive = HttpApiBuilder.group(HostApi, "payment-terms", (handlers) =>
 *   handlers.handleAll(PaymentTermsHttpApi.termsHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/payment-terms/schedule"]?.post?.operationId); // "payment-terms.terms.schedule"
 * ```
 */
export const termsHandlers: JsonApi.HandlersOf<
  typeof TermsGroup,
  PaymentTerms.PaymentTerms | Api.CallerServices
> = {
  "terms.create": ({ payload }) =>
    Internal.withPaymentTerms((terms) => terms.create(payload.data.attributes)).pipe(document),
  "terms.get": ({ params }) =>
    Internal.withPaymentTerms((terms) => terms.get(params.id)).pipe(document),
  "terms.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListPaymentTerms, query);
      const page = yield* Internal.findPaymentTerms(request);

      return JsonApi.collectionOf(
        page,
        resourceOf,
        "/payment-terms",
        JsonApiQuery.canonicalPairs(termsQuery)(query),
      );
    }),
  "terms.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withPaymentTerms((terms) =>
        terms.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(document),
  "terms.archive": ({ params, payload: { meta } }) =>
    Internal.withPaymentTerms((terms) => terms.archive(params.id, meta.version)).pipe(document),
  "terms.restore": ({ params, payload: { meta } }) =>
    Internal.withPaymentTerms((terms) => terms.restore(params.id, meta.version)).pipe(document),
  "terms.schedule": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withPaymentTerms((terms) => terms.schedule(meta)),
      (answer) => ({ meta: answer }),
    ),
};
