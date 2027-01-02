/**
 * The configurator over `effect/rpc`: the same commands and queries as over
 * HTTP.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Api from "../Api.js";
import * as Audit from "../Audit.js";
import * as Choice from "./Choice.js";
import * as ConfigurableProduct from "./ConfigurableProduct.js";
import * as Configuration from "./Configuration.js";
import * as Internal from "./internal/api.js";

const error = Api.Errors;
const success = ConfigurableProduct.ConfigurableProduct;
const id = ConfigurableProduct.ConfigurableProductId;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** Every command and query of `ConfigurableProducts` and `Configurator`. */
export const ConfiguratorRpcs = RpcGroup.make(
  Rpc.make("product.create", { payload: ConfigurableProduct.CreateInput, success, error }),
  Rpc.make("product.get", { payload: { id }, success, error }),
  Rpc.make("product.list", {
    payload: Internal.ListProducts,
    success: Api.page(success),
    error,
  }),
  Rpc.make("product.update", {
    payload: { id, input: ConfigurableProduct.UpdateInput, version },
    success,
    error,
  }),
  Rpc.make("product.archive", { payload: { id, version }, success, error }),
  Rpc.make("product.restore", { payload: { id, version }, success, error }),
  Rpc.make("check", { payload: Configuration.Input, success: Choice.Checked, error }),
  Rpc.make("configure", { payload: Configuration.Input, success: Configuration.Configured, error }),
  Rpc.make("get", {
    payload: { id: Configuration.ConfigurationId },
    success: Configuration.Configuration,
    error,
  }),
  Rpc.make("list", {
    payload: Internal.ListConfigurations,
    success: Api.page(Configuration.Configuration),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("configurator.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link ConfiguratorRpcs}.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as ConfiguratorRpc from "@thomasfosterau/effect-biz/configurator/Rpc";
 *
 * // Give it the services, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(ConfiguratorRpc.ConfiguratorRpcs).pipe(
 *   Layer.provide(ConfiguratorRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(ConfiguratorRpc.ConfiguratorRpcs.requests.has("configurator.check")); // true
 * ```
 */
export const layer = ConfiguratorRpcs.toLayer({
  "configurator.product.create": (input) =>
    Internal.withProducts((products) => products.create(input)),
  "configurator.product.get": (payload) =>
    Internal.withProducts((products) => products.get(payload.id)),
  "configurator.product.list": Internal.findProducts,
  "configurator.product.update": (payload) =>
    Internal.withProducts((products) =>
      products.update(payload.id, payload.input, payload.version),
    ),
  "configurator.product.archive": (payload) =>
    Internal.withProducts((products) => products.archive(payload.id, payload.version)),
  "configurator.product.restore": (payload) =>
    Internal.withProducts((products) => products.restore(payload.id, payload.version)),
  "configurator.check": (input) =>
    Internal.withConfigurator((configurator) => configurator.check(input)),
  "configurator.configure": (input) =>
    Internal.withConfigurator((configurator) => configurator.configure(input)),
  "configurator.get": (payload) =>
    Internal.withConfigurator((configurator) => configurator.get(payload.id)),
  "configurator.list": Internal.findConfigurations,
});
