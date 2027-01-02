/**
 * Dimensions over JSON:API: what a tenant tells its figures apart by, and
 * their values.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link dimensionsHandlers} for an example.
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
import * as DimensionSet from "../DimensionSet.js";
import * as EntityRef from "../EntityRef.js";
import * as JsonApi from "../JsonApi.js";
import * as Defaults from "./Defaults.js";
import * as Dimension from "./Dimension.js";
import type * as DimensionDefaults from "./DimensionDefaults.js";
import type * as Dimensions from "./Dimensions.js";
import type * as DimensionSettings from "./DimensionSettings.js";
import * as DimensionValue from "./DimensionValue.js";
import type * as DimensionValues from "./DimensionValues.js";
import * as Internal from "./internal/api.js";
import type * as LineDimensions from "./LineDimensions.js";
import * as Resolution from "./Resolution.js";
import * as Settings from "./Settings.js";

const equality = Filter.able(["eq", "in"]);

const DimensionResource = Resource.make("dimensions", {
  id: Dimension.DimensionId,
  attributes: {
    ...Struct.omit(Dimension.Dimension.fields, ["id", "audit"]),
    code: Dimension.Dimension.fields.code.pipe(equality),
    name: Dimension.Dimension.fields.name.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const dimensionResourceOf = (each: Dimension.Dimension) => ({
  type: "dimensions" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const DimensionDocument = [
  MediaType.asJsonApi(
    DimensionResource.document().annotate({ identifier: "DimensionDocument" }),
    200,
  ),
] as const;

const dimensionQuery = JsonApiQuery.schema(DimensionResource, {
  filter: true,
  sort: ["code", "name"],
  page: JsonApi.page,
  parameters: { archivedState: JsonApi.listParameters.archivedState },
});

const ValueResource = Resource.make("dimension-values", {
  id: DimensionSet.ValueId,
  attributes: {
    ...Struct.omit(DimensionValue.DimensionValue.fields, ["id", "audit"]),
    dimensionId: DimensionValue.DimensionValue.fields.dimensionId.pipe(equality),
    code: DimensionValue.DimensionValue.fields.code.pipe(equality),
    name: DimensionValue.DimensionValue.fields.name.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const valueResourceOf = (each: DimensionValue.DimensionValue) => ({
  type: "dimension-values" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const ValueDocument = [
  MediaType.asJsonApi(
    ValueResource.document().annotate({ identifier: "DimensionValueDocument" }),
    200,
  ),
] as const;

const valueQuery = JsonApiQuery.schema(ValueResource, {
  filter: true,
  sort: ["code", "name"],
  page: JsonApi.page,
  parameters: { archivedState: JsonApi.listParameters.archivedState },
});

/** The company's settings, as a list of one, or of none before it has any. */
const SettingsResource = Resource.make("dimension-settings", {
  id: Settings.SettingsId,
  attributes: Struct.omit(Settings.Settings.fields, ["id", "audit"]),
  meta: JsonApi.Meta,
});

const settingsResourceOf = (each: Settings.Settings) => ({
  type: "dimension-settings" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const SettingsDocument = [
  MediaType.asJsonApi(
    SettingsResource.document().annotate({ identifier: "DimensionSettingsDocument" }),
    200,
  ),
] as const;

const DefaultsResource = Resource.make("dimension-defaults", {
  id: Defaults.DefaultsId,
  attributes: Struct.omit(Defaults.Defaults.fields, ["id", "audit"]),
  meta: JsonApi.Meta,
});

const defaultsResourceOf = (each: Defaults.Defaults) => ({
  type: "dimension-defaults" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const DefaultsDocument = [
  MediaType.asJsonApi(
    DefaultsResource.document().annotate({ identifier: "DimensionDefaultsDocument" }),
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

/** Every command and query of the module. */
export const DimensionsGroup = Group.make("dimensions")
  .add(
    Endpoint.create(DimensionResource, {
      identifier: "create",
      payload: JsonApi.createPayload("dimensions", Dimension.CreateInput),
      idempotency: true,
      error: [...changeErrors, JsonApi.AlreadyExists],
    }),
    Endpoint.get(DimensionResource, { identifier: "get", error: JsonApi.NotFound }),
    Endpoint.list(DimensionResource, {
      identifier: "list",
      query: dimensionQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(DimensionResource, {
      identifier: "update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("dimensions"),
          id: Dimension.DimensionId,
          attributes: Dimension.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: changeErrors,
    }),
    Endpoint.action(DimensionResource, "archive", {
      path: "/dimensions/:id/archive",
      payload: JsonApi.VersionPayload,
      success: DimensionDocument,
      error: changeErrors,
    }),
    Endpoint.action(DimensionResource, "restore", {
      path: "/dimensions/:id/restore",
      payload: JsonApi.VersionPayload,
      success: DimensionDocument,
      error: changeErrors,
    }),
    Endpoint.create(ValueResource, {
      identifier: "value.create",
      payload: JsonApi.createPayload("dimension-values", DimensionValue.CreateInput),
      idempotency: true,
      error: [...changeErrors, JsonApi.AlreadyExists],
    }),
    Endpoint.get(ValueResource, { identifier: "value.get", error: JsonApi.NotFound }),
    Endpoint.list(ValueResource, {
      identifier: "value.list",
      query: valueQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(ValueResource, {
      identifier: "value.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("dimension-values"),
          id: DimensionSet.ValueId,
          attributes: DimensionValue.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: changeErrors,
    }),
    Endpoint.action(ValueResource, "value.archive", {
      path: "/dimension-values/:id/archive",
      payload: JsonApi.VersionPayload,
      success: ValueDocument,
      error: changeErrors,
    }),
    Endpoint.action(ValueResource, "value.restore", {
      path: "/dimension-values/:id/restore",
      payload: JsonApi.VersionPayload,
      success: ValueDocument,
      error: changeErrors,
    }),
    Endpoint.list(SettingsResource, { identifier: "settings.get" }),
    Endpoint.collectionAction(SettingsResource, "settings.configure", {
      method: "PATCH",
      path: "/dimension-settings",
      payload: JsonApi.actionPayload(Settings.ConfigureInput.fields),
      success: SettingsDocument,
      error: changeErrors,
    }),
    Endpoint.list(DefaultsResource, {
      identifier: "defaults.of",
      path: "/dimension-defaults/:entityKind/:entityId",
      params: EntityRef.fields,
    }),
    Endpoint.collectionAction(DefaultsResource, "defaults.set", {
      method: "PATCH",
      path: "/dimension-defaults",
      payload: JsonApi.actionPayload(Defaults.SetInput.fields),
      success: DefaultsDocument,
      error: changeErrors,
    }),
    Endpoint.collectionAction(DimensionResource, "resolve", {
      path: "/dimensions/resolve",
      payload: JsonApi.actionPayload(Resolution.Request.fields),
      success: JsonApi.actionPayload(Resolution.Resolution.fields),
      error: JsonApi.ValidationError,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const dimensionDocument = Effect.map((each: Dimension.Dimension) =>
  Handlers.data(dimensionResourceOf(each)),
);

const valueDocument = Effect.map((each: DimensionValue.DimensionValue) =>
  Handlers.data(valueResourceOf(each)),
);

/**
 * The handlers of {@link DimensionsGroup}, for the host to implement the
 * group with in its own API.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as DimensionsHttpApi from "@thomasfosterau/effect-biz/dimensions/HttpApi";
 *
 * const HostApi = HttpApi.make("host").add(DimensionsHttpApi.DimensionsGroup);
 *
 * // Give them the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const DimensionsLive = HttpApiBuilder.group(HostApi, "dimensions", (handlers) =>
 *   handlers.handleAll(DimensionsHttpApi.dimensionsHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/dimension-values"]?.post?.operationId); // "dimensions.value.create"
 * ```
 */
export const dimensionsHandlers: JsonApi.HandlersOf<
  typeof DimensionsGroup,
  | Dimensions.Dimensions
  | DimensionValues.DimensionValues
  | DimensionSettings.DimensionSettings
  | DimensionDefaults.DimensionDefaults
  | LineDimensions.LineDimensions
  | Api.CallerServices
> = {
  create: ({ payload }) =>
    Internal.withDimensions((dimensions) => dimensions.create(payload.data.attributes)).pipe(
      dimensionDocument,
    ),
  get: ({ params }) =>
    Internal.withDimensions((dimensions) => dimensions.get(params.id)).pipe(dimensionDocument),
  list: ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListDimensions, query);
      const page = yield* Internal.findDimensions(request);

      return JsonApi.collectionOf(
        page,
        dimensionResourceOf,
        "/dimensions",
        JsonApiQuery.canonicalPairs(dimensionQuery)(query),
      );
    }),
  update: ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withDimensions((dimensions) =>
        dimensions.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(dimensionDocument),
  archive: ({ params, payload: { meta } }) =>
    Internal.withDimensions((dimensions) => dimensions.archive(params.id, meta.version)).pipe(
      dimensionDocument,
    ),
  restore: ({ params, payload: { meta } }) =>
    Internal.withDimensions((dimensions) => dimensions.restore(params.id, meta.version)).pipe(
      dimensionDocument,
    ),
  "value.create": ({ payload }) =>
    Internal.withValues((values) => values.create(payload.data.attributes)).pipe(valueDocument),
  "value.get": ({ params }) =>
    Internal.withValues((values) => values.get(params.id)).pipe(valueDocument),
  "value.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListValues, query);
      const page = yield* Internal.findValues(request);

      return JsonApi.collectionOf(
        page,
        valueResourceOf,
        "/dimension-values",
        JsonApiQuery.canonicalPairs(valueQuery)(query),
      );
    }),
  "value.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withValues((values) => values.update(params.id, data.attributes, data.meta.version)),
    ).pipe(valueDocument),
  "value.archive": ({ params, payload: { meta } }) =>
    Internal.withValues((values) => values.archive(params.id, meta.version)).pipe(valueDocument),
  "value.restore": ({ params, payload: { meta } }) =>
    Internal.withValues((values) => values.restore(params.id, meta.version)).pipe(valueDocument),
  "settings.get": () =>
    Internal.withSettings((settings) => settings.get).pipe(
      Effect.map((settings) =>
        Handlers.collection(Array.map(Option.toArray(settings), settingsResourceOf)),
      ),
    ),
  "settings.configure": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withSettings((settings) => settings.configure(meta)),
      (settings) => Handlers.data(settingsResourceOf(settings)),
    ),
  "defaults.of": ({ params }) =>
    Effect.map(
      Internal.withDefaults((defaults) => defaults.of([params])),
      (defaults) => Handlers.collection(Array.map(defaults, defaultsResourceOf)),
    ),
  "defaults.set": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withDefaults((defaults) => defaults.set(meta)),
      (defaults) => Handlers.data(defaultsResourceOf(defaults)),
    ),
  resolve: ({ payload: { meta } }) =>
    Effect.map(Internal.resolve(meta), (answer) => ({ meta: answer })),
};
