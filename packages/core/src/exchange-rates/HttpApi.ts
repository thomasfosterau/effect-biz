/**
 * Exchange rates over JSON:API: enter one, import a day's, list them, and
 * ask which one counts.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link rateHandlers} for an example.
 *
 * @module
 */

import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as ExchangeRate from "../ExchangeRate.js";
import * as JsonApi from "../JsonApi.js";
import * as Internal from "./internal/api.js";
import type * as RateEntries from "./RateEntries.js";
import * as RateEntry from "./RateEntry.js";

const equality = Filter.able(["eq", "in"]);

const { fields } = RateEntry.RateEntry;

const RateResource = Resource.make("exchange-rates", {
  id: RateEntry.RateEntryId,
  attributes: {
    ...Struct.omit(fields, ["id", "audit"]),
    from: fields.from.pipe(equality),
    to: fields.to.pipe(equality),
    on: fields.on.pipe(Filter.able(["eq", "in", "gt", "gte", "lt", "lte"])),
    source: fields.source.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const resourceOf = (each: RateEntry.RateEntry) => ({
  type: "exchange-rates" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const ratesQuery = JsonApiQuery.schema(RateResource, {
  filter: true,
  sort: ["on", "sequence"],
  page: JsonApi.page,
});

/** The commands and queries of `RateEntries`. */
export const RateGroup = Group.make("exchange-rates")
  .add(
    Endpoint.create(RateResource, {
      identifier: "rate.enter",
      payload: JsonApi.createPayload("exchange-rates", RateEntry.EnterInput),
      idempotency: true,
      error: [JsonApi.ValidationError, JsonApi.ConcurrencyConflict],
    }),
    Endpoint.get(RateResource, { identifier: "rate.get", error: JsonApi.NotFound }),
    Endpoint.list(RateResource, {
      identifier: "rate.list",
      query: ratesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.collectionAction(RateResource, "rate.import", {
      path: "/exchange-rates/import",
      payload: JsonApi.actionPayload(RateEntry.ImportInput.fields),
      success: JsonApi.actionPayload(RateEntry.Imported.fields),
      error: [JsonApi.ValidationError, JsonApi.ConcurrencyConflict, JsonApi.Unsupported],
    }),
    Endpoint.collectionAction(RateResource, "rate.resolve", {
      path: "/exchange-rates/resolve",
      payload: JsonApi.actionPayload(RateEntry.RateInput.fields),
      success: JsonApi.actionPayload(ExchangeRate.ExchangeRate.fields),
      error: [JsonApi.ValidationError, JsonApi.BusinessRuleViolation],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const document = Effect.map((each: RateEntry.RateEntry) => Handlers.data(resourceOf(each)));

/**
 * The handlers of {@link RateGroup}, for the host to implement the group with
 * in its own API.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as ExchangeRatesHttpApi from "@thomasfosterau/effect-biz/exchange-rates/HttpApi";
 *
 * const HostApi = HttpApi.make("host").add(ExchangeRatesHttpApi.RateGroup);
 *
 * // Give them the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const RatesLive = HttpApiBuilder.group(HostApi, "exchange-rates", (handlers) =>
 *   handlers.handleAll(ExchangeRatesHttpApi.rateHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/exchange-rates/import"]?.post?.operationId); // "exchange-rates.rate.import"
 * ```
 */
export const rateHandlers: JsonApi.HandlersOf<
  typeof RateGroup,
  RateEntries.RateEntries | Api.CallerServices
> = {
  "rate.enter": ({ payload }) =>
    Internal.withRateEntries((entries) => entries.enter(payload.data.attributes)).pipe(document),
  "rate.get": ({ params }) =>
    Internal.withRateEntries((entries) => entries.get(params.id)).pipe(document),
  "rate.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListRateEntries, query);
      const page = yield* Internal.findRateEntries(request);

      return JsonApi.collectionOf(
        page,
        resourceOf,
        "/exchange-rates",
        JsonApiQuery.canonicalPairs(ratesQuery)(query),
      );
    }),
  "rate.import": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withRateEntries((entries) => entries.import(meta)),
      (answer) => ({ meta: answer }),
    ),
  "rate.resolve": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withRateEntries((entries) => entries.rate(meta)),
      (answer) => ({ meta: answer }),
    ),
};
