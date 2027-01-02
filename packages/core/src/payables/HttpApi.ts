/**
 * Payables over JSON:API.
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
import * as Internal from "./internal/api.js";
import * as Payable from "./Payable.js";
import type * as Payables from "./Payables.js";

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

/** The commands and queries of `Payables`. */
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
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const document = Effect.map((each: Payable.Payable) => Handlers.data(resourceOf(each)));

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
 * // Give them the service with `HttpRouter.provideRequest`, and `JsonApi.layer`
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
  Payables.Payables | Api.CallerServices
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
};
