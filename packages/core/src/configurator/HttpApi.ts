/**
 * The configurator over JSON:API: how products are configured, and the
 * configurations of them.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link configuratorHandlers} for an example.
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
import * as Choice from "./Choice.js";
import * as ConfigurableProduct from "./ConfigurableProduct.js";
import type * as ConfigurableProducts from "./ConfigurableProducts.js";
import * as Configuration from "./Configuration.js";
import type * as Configurator from "./Configurator.js";
import * as Internal from "./internal/api.js";

const equality = Filter.able(["eq", "in"]);
const product = ConfigurableProduct.ConfigurableProduct.fields;
const made = Configuration.Configuration.fields;

const ProductResource = Resource.make("configurable-products", {
  id: ConfigurableProduct.ConfigurableProductId,
  attributes: {
    ...Struct.omit(product, ["id", "audit"]),
    companyId: product.companyId.pipe(equality),
    productId: product.productId.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const productOf = (each: ConfigurableProduct.ConfigurableProduct) => ({
  type: "configurable-products" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const ProductDocument = [
  MediaType.asJsonApi(
    ProductResource.document().annotate({ identifier: "ConfigurableProductDocument" }),
    200,
  ),
] as const;

const productQuery = JsonApiQuery.schema(ProductResource, {
  filter: true,
  sort: ["productId"],
  page: JsonApi.page,
  parameters: { archivedState: JsonApi.listParameters.archivedState },
});

const ConfigurationResource = Resource.make("configurations", {
  id: Configuration.ConfigurationId,
  attributes: {
    ...Struct.omit(made, ["id", "audit"]),
    companyId: made.companyId.pipe(equality),
    configurableProductId: made.configurableProductId.pipe(equality),
    productId: made.productId.pipe(equality),
    variantId: made.variantId.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const configurationOf = (each: Configuration.Configuration) => ({
  type: "configurations" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const configurationQuery = JsonApiQuery.schema(ConfigurationResource, {
  filter: true,
  sort: ["variantId"],
  page: JsonApi.page,
  parameters: { archivedState: JsonApi.listParameters.archivedState },
});

const changeErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

/** Every command and query of `ConfigurableProducts` and `Configurator`. */
export const ConfiguratorGroup = Group.make("configurator")
  .add(
    Endpoint.create(ProductResource, {
      identifier: "product.create",
      payload: JsonApi.createPayload("configurable-products", ConfigurableProduct.CreateInput),
      idempotency: true,
      error: [...changeErrors, JsonApi.AlreadyExists],
    }),
    Endpoint.get(ProductResource, { identifier: "product.get", error: JsonApi.NotFound }),
    Endpoint.list(ProductResource, {
      identifier: "product.list",
      query: productQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(ProductResource, {
      identifier: "product.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("configurable-products"),
          id: ConfigurableProduct.ConfigurableProductId,
          attributes: ConfigurableProduct.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: changeErrors,
    }),
    Endpoint.action(ProductResource, "product.archive", {
      path: "/configurable-products/:id/archive",
      payload: JsonApi.VersionPayload,
      success: ProductDocument,
      error: changeErrors,
    }),
    Endpoint.action(ProductResource, "product.restore", {
      path: "/configurable-products/:id/restore",
      payload: JsonApi.VersionPayload,
      success: ProductDocument,
      error: changeErrors,
    }),
    Endpoint.collectionAction(ConfigurationResource, "check", {
      path: "/configurations/check",
      payload: JsonApi.actionPayload(Configuration.Input.fields),
      success: JsonApi.actionPayload(Choice.Checked.fields),
      error: [JsonApi.NotFound, JsonApi.ValidationError, JsonApi.BusinessRuleViolation],
    }),
    Endpoint.collectionAction(ConfigurationResource, "configure", {
      path: "/configurations/configure",
      payload: JsonApi.actionPayload(Configuration.Input.fields),
      success: JsonApi.actionPayload(Configuration.Configured.fields),
      error: [...changeErrors, JsonApi.AlreadyExists],
    }),
    Endpoint.get(ConfigurationResource, { identifier: "get", error: JsonApi.NotFound }),
    Endpoint.list(ConfigurationResource, {
      identifier: "list",
      query: configurationQuery,
      error: JsonApi.InvalidQuery,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const productDocument = Effect.map((each: ConfigurableProduct.ConfigurableProduct) =>
  Handlers.data(productOf(each)),
);

/**
 * The handlers of {@link ConfiguratorGroup}, for the host to implement the
 * group with in its own API.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as ConfiguratorHttpApi from "@thomasfosterau/effect-biz/configurator/HttpApi";
 *
 * const HostApi = HttpApi.make("host").add(ConfiguratorHttpApi.ConfiguratorGroup);
 *
 * // Give them the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const ConfiguratorLive = HttpApiBuilder.group(HostApi, "configurator", (handlers) =>
 *   handlers.handleAll(ConfiguratorHttpApi.configuratorHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/configurations/check"]?.post?.operationId); // "configurator.check"
 * ```
 */
export const configuratorHandlers: JsonApi.HandlersOf<
  typeof ConfiguratorGroup,
  ConfigurableProducts.ConfigurableProducts | Configurator.Configurator | Api.CallerServices
> = {
  "product.create": ({ payload }) =>
    Internal.withProducts((products) => products.create(payload.data.attributes)).pipe(
      productDocument,
    ),
  "product.get": ({ params }) =>
    Internal.withProducts((products) => products.get(params.id)).pipe(productDocument),
  "product.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListProducts, query);
      const page = yield* Internal.findProducts(request);

      return JsonApi.collectionOf(
        page,
        productOf,
        "/configurable-products",
        JsonApiQuery.canonicalPairs(productQuery)(query),
      );
    }),
  "product.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withProducts((products) =>
        products.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(productDocument),
  "product.archive": ({ params, payload: { meta } }) =>
    Internal.withProducts((products) => products.archive(params.id, meta.version)).pipe(
      productDocument,
    ),
  "product.restore": ({ params, payload: { meta } }) =>
    Internal.withProducts((products) => products.restore(params.id, meta.version)).pipe(
      productDocument,
    ),
  check: ({ payload: { meta } }) =>
    Internal.withConfigurator((configurator) => configurator.check(meta)).pipe(
      Effect.map((checked) => ({ meta: checked })),
    ),
  configure: ({ payload: { meta } }) =>
    Internal.withConfigurator((configurator) => configurator.configure(meta)).pipe(
      Effect.map((configured) => ({ meta: configured })),
    ),
  get: ({ params }) =>
    Internal.withConfigurator((configurator) => configurator.get(params.id)).pipe(
      Effect.map((each) => Handlers.data(configurationOf(each))),
    ),
  list: ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListConfigurations, query);
      const page = yield* Internal.findConfigurations(request);

      return JsonApi.collectionOf(
        page,
        configurationOf,
        "/configurations",
        JsonApiQuery.canonicalPairs(configurationQuery)(query),
      );
    }),
};
