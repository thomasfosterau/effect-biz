/**
 * Exchange rates over `effect/rpc`: the same commands and queries as over
 * HTTP.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Api from "../Api.js";
import * as ExchangeRate from "../ExchangeRate.js";
import * as Internal from "./internal/api.js";
import * as RateEntry from "./RateEntry.js";

const error = Api.Errors;

/** The commands and queries of `RateEntries`. */
export const RateRpcs = RpcGroup.make(
  Rpc.make("rate.enter", { payload: RateEntry.EnterInput, success: RateEntry.RateEntry, error }),
  Rpc.make("rate.get", {
    payload: { id: RateEntry.RateEntryId },
    success: RateEntry.RateEntry,
    error,
  }),
  Rpc.make("rate.list", {
    payload: Internal.ListRateEntries,
    success: Api.page(RateEntry.RateEntry),
    error,
  }),
  Rpc.make("rate.import", { payload: RateEntry.ImportInput, success: RateEntry.Imported, error }),
  Rpc.make("rate.resolve", {
    payload: RateEntry.RateInput,
    success: ExchangeRate.ExchangeRate,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("exchange-rates.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link RateRpcs}.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as ExchangeRatesRpc from "@thomasfosterau/effect-biz/exchange-rates/Rpc";
 *
 * // Give it the services, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(ExchangeRatesRpc.RateRpcs).pipe(
 *   Layer.provide(ExchangeRatesRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(ExchangeRatesRpc.RateRpcs.requests.has("exchange-rates.rate.enter")); // true
 * ```
 */
export const layer = RateRpcs.toLayer({
  "exchange-rates.rate.enter": (input) =>
    Internal.withRateEntries((entries) => entries.enter(input)),
  "exchange-rates.rate.get": ({ id }) => Internal.withRateEntries((entries) => entries.get(id)),
  "exchange-rates.rate.list": Internal.findRateEntries,
  "exchange-rates.rate.import": (input) =>
    Internal.withRateEntries((entries) => entries.import(input)),
  "exchange-rates.rate.resolve": (input) =>
    Internal.withRateEntries((entries) => entries.rate(input)),
});
