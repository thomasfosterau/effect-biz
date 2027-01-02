/**
 * Typed clients of parties and their profiles, for a browser or any other
 * program that calls a host: {@link makeHttp} over JSON:API and
 * {@link makeRpc} over RPC. They load the module's schemas and rules, and none
 * of its services.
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
import { PartyApi } from "./internal/httpGroups.js";
import { PartyRpcs } from "./internal/rpcGroups.js";

export { PartyApi, PartyGroup, PartyResource } from "./internal/httpGroups.js";
export { PartyRpcs } from "./internal/rpcGroups.js";

/** A client of parties and their profiles over JSON:API, by group and then by command. */
export type Http<E = never> = HttpApiClient.ForApi<typeof PartyApi, E>;

/** A client of parties and their profiles over RPC, by command. */
export type Rpc = RpcClient.FromGroup<typeof PartyRpcs, RpcClientError>;

/**
 * A client of parties and their profiles over JSON:API. Every call fails with
 * the same `BizError` that the service raised. A host that doesn't serve the
 * group answers 404.
 *
 * Add the headers that the host authenticates by with `transformClient`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
 * import * as PartyClient from "@thomasfosterau/effect-biz/party/Client";
 *
 * const customers = Effect.gen(function* () {
 *   const client = yield* PartyClient.makeHttp({
 *     baseUrl: "https://erp.example.com",
 *     transformClient: HttpClient.mapRequest(HttpClientRequest.setHeader("x-company-id", "…")),
 *   });
 *   const { data } = yield* client.parties["party.list"]({
 *     query: { role: "customer", sort: [{ field: "displayName", direction: "asc" }] },
 *   });
 *   return data.map(({ attributes }) => attributes.displayName);
 * });
 *
 * // Calls the host when invoked.
 * export const load = () =>
 *   Effect.runPromise(customers.pipe(Effect.provide(FetchHttpClient.layer)));
 * ```
 */
export const makeHttp = <const Options extends JsonApiClient.MakeOptions = object>(
  options?: Options,
): Effect.Effect<Http<JsonApiClient.DecodedErrors<Options>>, never, HttpClient.HttpClient> =>
  JsonApiClient.make(PartyApi, options);

/**
 * A client of parties and their profiles over RPC, on the protocol that the
 * host serves (`RpcClient.layerProtocolHttp`, with its serialization). An RPC
 * that the host doesn't serve is a defect.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import { FetchHttpClient } from "effect/http";
 * import { RpcClient, RpcSerialization } from "effect/rpc";
 * import * as PartyClient from "@thomasfosterau/effect-biz/party/Client";
 *
 * const protocol = RpcClient.layerProtocolHttp({ url: "https://erp.example.com/rpc" }).pipe(
 *   Layer.provide([RpcSerialization.layerJson, FetchHttpClient.layer]),
 * );
 *
 * const suppliers = Effect.gen(function* () {
 *   const client = yield* PartyClient.makeRpc;
 *   const { items } = yield* client["parties.party.list"]({
 *     query: {},
 *     holding: { role: "supplier" },
 *     page: { limit: 20 },
 *   });
 *   return items.map(({ displayName }) => displayName);
 * });
 *
 * // Calls the host when invoked.
 * export const load = () =>
 *   Effect.runPromise(suppliers.pipe(Effect.scoped, Effect.provide(protocol)));
 * ```
 */
export const makeRpc: Effect.Effect<Rpc, never, RpcClient.Protocol | Scope.Scope> =
  /* @__PURE__ */ RpcClient.make(PartyRpcs);
