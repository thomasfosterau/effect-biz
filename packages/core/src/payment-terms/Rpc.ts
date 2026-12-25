/**
 * Payment terms over `effect/rpc`: the same commands and queries as over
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
import * as PaymentTerm from "./PaymentTerm.js";
import * as PaymentTerms from "./PaymentTerms.js";

const error = Api.Errors;

const success = PaymentTerm.PaymentTerm;

const id = PaymentTerm.PaymentTermId;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** The commands and queries of `PaymentTerms`. */
export const TermsRpcs = RpcGroup.make(
  Rpc.make("terms.create", { payload: PaymentTerm.CreateInput, success, error }),
  Rpc.make("terms.get", { payload: { id }, success, error }),
  Rpc.make("terms.list", {
    payload: Internal.ListPaymentTerms,
    success: Api.page(success),
    error,
  }),
  Rpc.make("terms.update", {
    payload: { id, input: PaymentTerm.UpdateInput, version },
    success,
    error,
  }),
  Rpc.make("terms.archive", { payload: { id, version }, success, error }),
  Rpc.make("terms.restore", { payload: { id, version }, success, error }),
  Rpc.make("terms.schedule", {
    payload: PaymentTerms.ScheduleRequest,
    success: PaymentTerm.Schedule,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("payment-terms.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link TermsRpcs}.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as PaymentTermsRpc from "@thomasfosterau/effect-biz/payment-terms/Rpc";
 *
 * // Give it the services, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(PaymentTermsRpc.TermsRpcs).pipe(
 *   Layer.provide(PaymentTermsRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(PaymentTermsRpc.TermsRpcs.requests.has("payment-terms.terms.schedule")); // true
 * ```
 */
export const layer = TermsRpcs.toLayer({
  "payment-terms.terms.create": (input) =>
    Internal.withPaymentTerms((terms) => terms.create(input)),
  "payment-terms.terms.get": ({ id: at }) => Internal.withPaymentTerms((terms) => terms.get(at)),
  "payment-terms.terms.list": Internal.findPaymentTerms,
  "payment-terms.terms.update": ({ id: at, input, version: read }) =>
    Internal.withPaymentTerms((terms) => terms.update(at, input, read)),
  "payment-terms.terms.archive": ({ id: at, version: read }) =>
    Internal.withPaymentTerms((terms) => terms.archive(at, read)),
  "payment-terms.terms.restore": ({ id: at, version: read }) =>
    Internal.withPaymentTerms((terms) => terms.restore(at, read)),
  "payment-terms.terms.schedule": (input) =>
    Internal.withPaymentTerms((terms) => terms.schedule(input)),
});
