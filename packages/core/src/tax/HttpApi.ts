/**
 * Tax over JSON:API: a company's tax codes and settings, and the tax on a
 * document.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link taxHandlers} for an example.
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
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as JsonApi from "../JsonApi.js";
import * as Internal from "./internal/api.js";
import * as Calculation from "./Calculation.js";
import * as Settings from "./Settings.js";
import * as TaxCode from "./TaxCode.js";
import type * as TaxCodes from "./TaxCodes.js";
import * as Taxes from "./Taxes.js";
import type * as TaxSettings from "./TaxSettings.js";

const equality = Filter.able(["eq", "in"]);

const { fields } = TaxCode.TaxCode;

const CodeResource = Resource.make("tax-codes", {
  id: TaxCode.TaxCodeId,
  attributes: {
    ...Struct.omit(fields, ["id", "audit"]),
    code: fields.code.pipe(equality),
    name: fields.name.pipe(equality),
    companyId: fields.companyId.pipe(equality),
    use: fields.use.pipe(equality),
    kind: fields.kind.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const resourceOf = (each: TaxCode.TaxCode) => ({
  type: "tax-codes" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const CodeDocument = [
  MediaType.asJsonApi(CodeResource.document().annotate({ identifier: "TaxCodeDocument" }), 200),
] as const;

const codesQuery = JsonApiQuery.schema(CodeResource, {
  filter: true,
  sort: ["code", "name"],
  page: JsonApi.page,
  parameters: { archivedState: JsonApi.listParameters.archivedState },
});

const { fields: settingsFields } = Settings.Settings;

/** The company's settings, as a list of one, or of none before it has any. */
const SettingsResource = Resource.make("tax-settings", {
  id: Settings.SettingsId,
  attributes: Struct.omit(settingsFields, ["id", "audit"]),
  meta: JsonApi.Meta,
});

const settingsOf = (each: Settings.Settings) => ({
  type: "tax-settings" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const SettingsDocument = [
  MediaType.asJsonApi(
    SettingsResource.document().annotate({ identifier: "TaxSettingsDocument" }),
    200,
  ),
] as const;

const changeErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

/** Every command and query of `TaxCodes`, `TaxSettings` and `Taxes`. */
export const TaxGroup = Group.make("tax")
  .add(
    Endpoint.create(CodeResource, {
      identifier: "code.create",
      payload: JsonApi.createPayload("tax-codes", TaxCode.CreateInput),
      idempotency: true,
      error: [...changeErrors, JsonApi.AlreadyExists],
    }),
    Endpoint.get(CodeResource, { identifier: "code.get", error: JsonApi.NotFound }),
    Endpoint.list(CodeResource, {
      identifier: "code.list",
      query: codesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(CodeResource, {
      identifier: "code.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("tax-codes"),
          id: TaxCode.TaxCodeId,
          attributes: TaxCode.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: changeErrors,
    }),
    Endpoint.action(CodeResource, "code.archive", {
      path: "/tax-codes/:id/archive",
      payload: JsonApi.VersionPayload,
      success: CodeDocument,
      error: changeErrors,
    }),
    Endpoint.action(CodeResource, "code.restore", {
      path: "/tax-codes/:id/restore",
      payload: JsonApi.VersionPayload,
      success: CodeDocument,
      error: changeErrors,
    }),
    Endpoint.list(SettingsResource, { identifier: "settings.get" }),
    Endpoint.collectionAction(SettingsResource, "settings.configure", {
      method: "PATCH",
      path: "/tax-settings",
      payload: JsonApi.actionPayload(Settings.ConfigureInput.fields),
      success: SettingsDocument,
      error: changeErrors,
    }),
    Endpoint.collectionAction(CodeResource, "calculate", {
      path: "/tax/calculate",
      payload: JsonApi.actionPayload(Taxes.Request.fields),
      success: JsonApi.actionPayload(Calculation.Calculation.fields),
      error: [JsonApi.NotFound, JsonApi.ValidationError, JsonApi.BusinessRuleViolation],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const document = Effect.map((each: TaxCode.TaxCode) => Handlers.data(resourceOf(each)));

/**
 * The handlers of {@link TaxGroup}, for the host to implement the group
 * with in its own API.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as TaxHttpApi from "@thomasfosterau/effect-biz/tax/HttpApi";
 *
 * const HostApi = HttpApi.make("host").add(TaxHttpApi.TaxGroup);
 *
 * // Give them the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const TaxLive = HttpApiBuilder.group(HostApi, "tax", (handlers) =>
 *   handlers.handleAll(TaxHttpApi.taxHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/tax/calculate"]?.post?.operationId); // "tax.calculate"
 * ```
 */
export const taxHandlers: JsonApi.HandlersOf<
  typeof TaxGroup,
  TaxCodes.TaxCodes | TaxSettings.TaxSettings | Taxes.Taxes | Api.CallerServices
> = {
  "code.create": ({ payload }) =>
    Internal.withTaxCodes((codes) => codes.create(payload.data.attributes)).pipe(document),
  "code.get": ({ params }) => Internal.withTaxCodes((codes) => codes.get(params.id)).pipe(document),
  "code.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListTaxCodes, query);
      const page = yield* Internal.findTaxCodes(request);

      return JsonApi.collectionOf(
        page,
        resourceOf,
        "/tax-codes",
        JsonApiQuery.canonicalPairs(codesQuery)(query),
      );
    }),
  "code.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withTaxCodes((codes) => codes.update(params.id, data.attributes, data.meta.version)),
    ).pipe(document),
  "code.archive": ({ params, payload: { meta } }) =>
    Internal.withTaxCodes((codes) => codes.archive(params.id, meta.version)).pipe(document),
  "code.restore": ({ params, payload: { meta } }) =>
    Internal.withTaxCodes((codes) => codes.restore(params.id, meta.version)).pipe(document),
  "settings.get": () =>
    Internal.withTaxSettings((settings) => settings.get).pipe(
      Effect.map((settings) =>
        Handlers.collection(Array.map(Option.toArray(settings), settingsOf)),
      ),
    ),
  "settings.configure": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withTaxSettings((settings) => settings.configure(meta)),
      (settings) => Handlers.data(settingsOf(settings)),
    ),
  calculate: ({ payload: { meta } }) =>
    Effect.map(Internal.calculate(meta), (answer) => ({ meta: answer })),
};
