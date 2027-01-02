/**
 * Dimensions over `effect/rpc`: the same commands and queries as over HTTP.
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
import * as DimensionSet from "../DimensionSet.js";
import * as EntityRef from "../EntityRef.js";
import * as Defaults from "./Defaults.js";
import * as Dimension from "./Dimension.js";
import * as DimensionValue from "./DimensionValue.js";
import * as Internal from "./internal/api.js";
import * as Resolution from "./Resolution.js";
import * as Settings from "./Settings.js";

const error = Api.Errors;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** Every command and query of the module. */
export const DimensionsRpcs = RpcGroup.make(
  Rpc.make("create", { payload: Dimension.CreateInput, success: Dimension.Dimension, error }),
  Rpc.make("get", { payload: { id: Dimension.DimensionId }, success: Dimension.Dimension, error }),
  Rpc.make("list", {
    payload: Internal.ListDimensions,
    success: Api.page(Dimension.Dimension),
    error,
  }),
  Rpc.make("update", {
    payload: { id: Dimension.DimensionId, input: Dimension.UpdateInput, version },
    success: Dimension.Dimension,
    error,
  }),
  Rpc.make("archive", {
    payload: { id: Dimension.DimensionId, version },
    success: Dimension.Dimension,
    error,
  }),
  Rpc.make("restore", {
    payload: { id: Dimension.DimensionId, version },
    success: Dimension.Dimension,
    error,
  }),
  Rpc.make("value.create", {
    payload: DimensionValue.CreateInput,
    success: DimensionValue.DimensionValue,
    error,
  }),
  Rpc.make("value.get", {
    payload: { id: DimensionSet.ValueId },
    success: DimensionValue.DimensionValue,
    error,
  }),
  Rpc.make("value.list", {
    payload: Internal.ListValues,
    success: Api.page(DimensionValue.DimensionValue),
    error,
  }),
  Rpc.make("value.update", {
    payload: { id: DimensionSet.ValueId, input: DimensionValue.UpdateInput, version },
    success: DimensionValue.DimensionValue,
    error,
  }),
  Rpc.make("value.archive", {
    payload: { id: DimensionSet.ValueId, version },
    success: DimensionValue.DimensionValue,
    error,
  }),
  Rpc.make("value.restore", {
    payload: { id: DimensionSet.ValueId, version },
    success: DimensionValue.DimensionValue,
    error,
  }),
  Rpc.make("settings.get", { success: Schema.OptionFromNullOr(Settings.Settings), error }),
  Rpc.make("settings.configure", {
    payload: Settings.ConfigureInput,
    success: Settings.Settings,
    error,
  }),
  Rpc.make("defaults.of", {
    payload: EntityRef.fields,
    success: Schema.Array(Defaults.Defaults),
    error,
  }),
  Rpc.make("defaults.set", { payload: Defaults.SetInput, success: Defaults.Defaults, error }),
  Rpc.make("resolve", { payload: Resolution.Request, success: Resolution.Resolution, error }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("dimensions.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link DimensionsRpcs}.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as DimensionsRpc from "@thomasfosterau/effect-biz/dimensions/Rpc";
 *
 * // Give it the services, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(DimensionsRpc.DimensionsRpcs).pipe(
 *   Layer.provide(DimensionsRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(DimensionsRpc.DimensionsRpcs.requests.has("dimensions.value.create")); // true
 * ```
 */
export const layer = DimensionsRpcs.toLayer({
  "dimensions.create": (input) => Internal.withDimensions((dimensions) => dimensions.create(input)),
  "dimensions.get": ({ id }) => Internal.withDimensions((dimensions) => dimensions.get(id)),
  "dimensions.list": Internal.findDimensions,
  "dimensions.update": ({ id, input, version: read }) =>
    Internal.withDimensions((dimensions) => dimensions.update(id, input, read)),
  "dimensions.archive": ({ id, version: read }) =>
    Internal.withDimensions((dimensions) => dimensions.archive(id, read)),
  "dimensions.restore": ({ id, version: read }) =>
    Internal.withDimensions((dimensions) => dimensions.restore(id, read)),
  "dimensions.value.create": (input) => Internal.withValues((values) => values.create(input)),
  "dimensions.value.get": ({ id }) => Internal.withValues((values) => values.get(id)),
  "dimensions.value.list": Internal.findValues,
  "dimensions.value.update": ({ id, input, version: read }) =>
    Internal.withValues((values) => values.update(id, input, read)),
  "dimensions.value.archive": ({ id, version: read }) =>
    Internal.withValues((values) => values.archive(id, read)),
  "dimensions.value.restore": ({ id, version: read }) =>
    Internal.withValues((values) => values.restore(id, read)),
  "dimensions.settings.get": () => Internal.withSettings((settings) => settings.get),
  "dimensions.settings.configure": (input) =>
    Internal.withSettings((settings) => settings.configure(input)),
  "dimensions.defaults.of": (record) => Internal.withDefaults((defaults) => defaults.of([record])),
  "dimensions.defaults.set": (input) => Internal.withDefaults((defaults) => defaults.set(input)),
  "dimensions.resolve": Internal.resolve,
});
