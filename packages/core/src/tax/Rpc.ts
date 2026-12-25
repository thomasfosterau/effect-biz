/**
 * Tax over `effect/rpc`: the same commands and queries as over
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
import * as Internal from "./internal/api.js";
import * as Calculation from "./Calculation.js";
import * as Settings from "./Settings.js";
import * as TaxCode from "./TaxCode.js";
import * as Taxes from "./Taxes.js";

const error = Api.Errors;

const success = TaxCode.TaxCode;

const id = TaxCode.TaxCodeId;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** Every command and query of `TaxCodes`, `TaxSettings` and `Taxes`. */
export const TaxRpcs = RpcGroup.make(
  Rpc.make("code.create", { payload: TaxCode.CreateInput, success, error }),
  Rpc.make("code.get", { payload: { id }, success, error }),
  Rpc.make("code.list", {
    payload: Internal.ListTaxCodes,
    success: Api.page(success),
    error,
  }),
  Rpc.make("code.update", {
    payload: { id, input: TaxCode.UpdateInput, version },
    success,
    error,
  }),
  Rpc.make("code.archive", { payload: { id, version }, success, error }),
  Rpc.make("code.restore", { payload: { id, version }, success, error }),
  Rpc.make("settings.get", { success: Schema.OptionFromNullOr(Settings.Settings), error }),
  Rpc.make("settings.configure", {
    payload: Settings.ConfigureInput,
    success: Settings.Settings,
    error,
  }),
  Rpc.make("calculate", { payload: Taxes.Request, success: Calculation.Calculation, error }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("tax.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link TaxRpcs}.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as TaxRpc from "@thomasfosterau/effect-biz/tax/Rpc";
 *
 * // Give it the services, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(TaxRpc.TaxRpcs).pipe(
 *   Layer.provide(TaxRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(TaxRpc.TaxRpcs.requests.has("tax.calculate")); // true
 * ```
 */
export const layer = TaxRpcs.toLayer({
  "tax.code.create": (input) => Internal.withTaxCodes((codes) => codes.create(input)),
  "tax.code.get": ({ id: at }) => Internal.withTaxCodes((codes) => codes.get(at)),
  "tax.code.list": Internal.findTaxCodes,
  "tax.code.update": ({ id: at, input, version: read }) =>
    Internal.withTaxCodes((codes) => codes.update(at, input, read)),
  "tax.code.archive": ({ id: at, version: read }) =>
    Internal.withTaxCodes((codes) => codes.archive(at, read)),
  "tax.code.restore": ({ id: at, version: read }) =>
    Internal.withTaxCodes((codes) => codes.restore(at, read)),
  "tax.settings.get": () => Internal.withTaxSettings((settings) => settings.get),
  "tax.settings.configure": (input) =>
    Internal.withTaxSettings((settings) => settings.configure(input)),
  "tax.calculate": Internal.calculate,
});
