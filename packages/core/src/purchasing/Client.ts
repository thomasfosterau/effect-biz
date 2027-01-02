/**
 * Typed clients of purchasing, for a browser or any other program that calls
 * a host: {@link makeHttp} over JSON:API and {@link makeRpc} over RPC. They
 * load purchasing's schemas and rules, and none of its services.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`. An application
 * that calls several modules adds their groups, which are exported here too,
 * to one API or RPC group of its own.
 *
 * See {@link makeHttp} for an example.
 *
 * @module
 */

import * as JsonApiClient from "@thomasfosterau/effect-jsonapi/Client";
import type * as HttpClient from "effect/http/HttpClient";
import type * as HttpApiClient from "effect/http-api/HttpApiClient";
import type * as Effect from "effect/Effect";
import * as RpcClient from "effect/rpc/RpcClient";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import type * as Scope from "effect/Scope";
import { PurchasingApi } from "./internal/httpGroups.js";
import { PurchasingRpcs } from "./internal/rpcGroups.js";

export {
  OrderDocumentGroup,
  OrderGroup,
  PurchasingApi,
  ReceivingGroup,
  RequestGroup,
  RequisitionGroup,
  ReturnGroup,
  SuggestionGroup,
} from "./internal/httpGroups.js";
export {
  OrderDocumentRpcs,
  OrderRpcs,
  PurchasingRpcs,
  ReceivingRpcs,
  RequestRpcs,
  RequisitionRpcs,
  ReturnRpcs,
  SuggestionRpcs,
} from "./internal/rpcGroups.js";

/** A client of purchasing over JSON:API, by group and then by command. */
export type Http<E = never> = HttpApiClient.ForApi<typeof PurchasingApi, E>;

/** A client of purchasing over RPC, by command. */
export type Rpc = RpcClient.FromGroup<typeof PurchasingRpcs, RpcClientError>;

/**
 * A client of purchasing over JSON:API. Every call fails with the same
 * `BizError` that the service raised. A group that the host doesn't serve
 * answers 404.
 *
 * Add the headers that the host authenticates by with `transformClient`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
 * import * as PurchasingClient from "@thomasfosterau/effect-biz/purchasing/Client";
 *
 * const sentOrders = Effect.gen(function* () {
 *   const client = yield* PurchasingClient.makeHttp({
 *     baseUrl: "https://erp.example.com",
 *     transformClient: HttpClient.mapRequest(HttpClientRequest.setHeader("x-company-id", "…")),
 *   });
 *   const { data } = yield* client["purchase-orders"]["purchase-order.list"]({
 *     query: { sort: [{ field: "orderedOn", direction: "desc" }] },
 *   });
 *   return data.map(({ attributes }) => attributes.number);
 * });
 *
 * // Calls the host when invoked.
 * export const load = () =>
 *   Effect.runPromise(sentOrders.pipe(Effect.provide(FetchHttpClient.layer)));
 * ```
 */
export const makeHttp = <const Options extends JsonApiClient.MakeOptions = object>(
  options?: Options,
): Effect.Effect<Http<JsonApiClient.DecodedErrors<Options>>, never, HttpClient.HttpClient> =>
  JsonApiClient.make(PurchasingApi, options);

/**
 * A client of purchasing over RPC, on the protocol that the host serves
 * (`RpcClient.layerProtocolHttp`, with its serialization). An RPC that the
 * host doesn't serve is a defect.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import { FetchHttpClient } from "effect/http";
 * import { RpcClient, RpcSerialization } from "effect/rpc";
 * import * as PurchasingClient from "@thomasfosterau/effect-biz/purchasing/Client";
 *
 * const protocol = RpcClient.layerProtocolHttp({ url: "https://erp.example.com/rpc" }).pipe(
 *   Layer.provide([RpcSerialization.layerJson, FetchHttpClient.layer]),
 * );
 *
 * const openOrders = Effect.gen(function* () {
 *   const client = yield* PurchasingClient.makeRpc;
 *   const { items } = yield* client["purchase-orders.purchase-order.list"]({
 *     query: { eq: { status: "sent" } },
 *     page: { limit: 20 },
 *   });
 *   return items.map(({ number }) => number);
 * });
 *
 * // Calls the host when invoked.
 * export const load = () =>
 *   Effect.runPromise(openOrders.pipe(Effect.scoped, Effect.provide(protocol)));
 * ```
 */
export const makeRpc: Effect.Effect<Rpc, never, RpcClient.Protocol | Scope.Scope> =
  /* @__PURE__ */ RpcClient.make(PurchasingRpcs);
