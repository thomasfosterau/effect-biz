/**
 * Typed clients of sales, for a browser or any other program that calls
 * a host: {@link makeHttp} over JSON:API and {@link makeRpc} over RPC. They
 * load sales' schemas and rules, and none of its services.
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
import { SalesApi } from "./internal/httpGroups.js";
import { SalesRpcs } from "./internal/rpcGroups.js";

export {
  InvoicingGroup,
  OrderGroup,
  QuotationGroup,
  ReportGroup,
  ReturnGroup,
  SalesApi,
  SalesDocumentGroup,
} from "./internal/httpGroups.js";
export {
  InvoicingRpcs,
  OrderRpcs,
  QuotationRpcs,
  ReportRpcs,
  ReturnRpcs,
  SalesDocumentRpcs,
  SalesRpcs,
} from "./internal/rpcGroups.js";

/** A client of sales over JSON:API, by group and then by command. */
export type Http<E = never> = HttpApiClient.ForApi<typeof SalesApi, E>;

/** A client of sales over RPC, by command. */
export type Rpc = RpcClient.FromGroup<typeof SalesRpcs, RpcClientError>;

/**
 * A client of sales over JSON:API. Every call fails with the same
 * `BizError` that the service raised. A group that the host doesn't serve
 * answers 404.
 *
 * Add the headers that the host authenticates by with `transformClient`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
 * import * as SalesClient from "@thomasfosterau/effect-biz/sales/Client";
 *
 * const recentQuotations = Effect.gen(function* () {
 *   const client = yield* SalesClient.makeHttp({
 *     baseUrl: "https://erp.example.com",
 *     transformClient: HttpClient.mapRequest(HttpClientRequest.setHeader("x-company-id", "…")),
 *   });
 *   const { data } = yield* client.quotations["quotation.list"]({
 *     query: { sort: [{ field: "pricedOn", direction: "desc" }] },
 *   });
 *   return data.map(({ attributes }) => attributes.number);
 * });
 *
 * // Calls the host when invoked.
 * export const load = () =>
 *   Effect.runPromise(recentQuotations.pipe(Effect.provide(FetchHttpClient.layer)));
 * ```
 */
export const makeHttp = <const Options extends JsonApiClient.MakeOptions = object>(
  options?: Options,
): Effect.Effect<Http<JsonApiClient.DecodedErrors<Options>>, never, HttpClient.HttpClient> =>
  JsonApiClient.make(SalesApi, options);

/**
 * A client of sales over RPC, on the protocol that the host serves
 * (`RpcClient.layerProtocolHttp`, with its serialization). An RPC that the
 * host doesn't serve is a defect.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import { FetchHttpClient } from "effect/http";
 * import { RpcClient, RpcSerialization } from "effect/rpc";
 * import * as SalesClient from "@thomasfosterau/effect-biz/sales/Client";
 *
 * const protocol = RpcClient.layerProtocolHttp({ url: "https://erp.example.com/rpc" }).pipe(
 *   Layer.provide([RpcSerialization.layerJson, FetchHttpClient.layer]),
 * );
 *
 * const openOrders = Effect.gen(function* () {
 *   const client = yield* SalesClient.makeRpc;
 *   const { items } = yield* client["sales-orders.sales-order.list"]({
 *     query: { eq: { status: "confirmed" } },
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
  /* @__PURE__ */ RpcClient.make(SalesRpcs);
