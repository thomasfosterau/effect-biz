/**
 * Payables over `effect/rpc`: the same commands and queries as over HTTP.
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
import * as Ageing from "./Ageing.js";
import * as Internal from "./internal/api.js";
import * as Payable from "./Payable.js";

const error = Api.Errors;

const success = Payable.Payable;

const id = Payable.PayableId;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** The commands and queries of `Payables`. */
export const PayableRpcs = RpcGroup.make(
  Rpc.make("payable.get", { payload: { id }, success, error }),
  Rpc.make("payable.list", {
    payload: Internal.ListPayables,
    success: Api.page(success),
    error,
  }),
  Rpc.make("payable.hold", {
    payload: { id, reason: Schema.optionalKey(Payable.Text), version },
    success,
    error,
  }),
  Rpc.make("payable.release", { payload: { id, version }, success, error }),
  Rpc.make("payable.ageing", { payload: Ageing.AgeingInput, success: Ageing.Ageing, error }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("payables.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link PayableRpcs}.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as PayablesRpc from "@thomasfosterau/effect-biz/payables/Rpc";
 *
 * // Give it the service, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(PayablesRpc.PayableRpcs).pipe(
 *   Layer.provide(PayablesRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(PayablesRpc.PayableRpcs.requests.has("payables.payable.hold")); // true
 * ```
 */
export const layer = PayableRpcs.toLayer({
  "payables.payable.get": ({ id: at }) => Internal.withPayables((payables) => payables.get(at)),
  "payables.payable.list": Internal.findPayables,
  "payables.payable.hold": ({ id: at, reason, version: read }) =>
    Internal.withPayables((payables) => payables.hold(at, reason, read)),
  "payables.payable.release": ({ id: at, version: read }) =>
    Internal.withPayables((payables) => payables.release(at, read)),
  "payables.payable.ageing": (input) => Internal.withPayables((payables) => payables.ageing(input)),
});
