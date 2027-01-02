/**
 * Typed clients of the catalogue, for a browser or any other program that calls
 * a host: {@link makeHttp} over JSON:API and {@link makeRpc} over RPC. They
 * load the catalogue's schemas and rules, and none of its services.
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
import { CatalogueApi } from "./internal/httpGroups.js";
import { AllCatalogueRpcs } from "./internal/rpcGroups.js";

export {
  CatalogueApi,
  CatalogueGroup,
  PricingGroup,
  SupplierProductGroup,
} from "./internal/httpGroups.js";
export {
  AllCatalogueRpcs,
  CatalogueRpcs,
  PricingRpcs,
  SupplierProductRpcs,
} from "./internal/rpcGroups.js";

/** A client of the catalogue over JSON:API, by group and then by command. */
export type Http<E = never> = HttpApiClient.ForApi<typeof CatalogueApi, E>;

/** A client of the catalogue over RPC, by command. */
export type Rpc = RpcClient.FromGroup<typeof AllCatalogueRpcs, RpcClientError>;

/**
 * A client of the catalogue over JSON:API. Every call fails with the same
 * `BizError` that the service raised. A group that the host doesn't serve
 * answers 404.
 *
 * Add the headers that the host authenticates by with `transformClient`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
 * import * as CatalogueClient from "@thomasfosterau/effect-biz/catalogue/Client";
 *
 * const sellable = Effect.gen(function* () {
 *   const client = yield* CatalogueClient.makeHttp({
 *     baseUrl: "https://erp.example.com",
 *     transformClient: HttpClient.mapRequest(HttpClientRequest.setHeader("x-company-id", "…")),
 *   });
 *   const { data } = yield* client.catalogue["product.list"]({
 *     query: { searchText: "chair", sort: [{ field: "name", direction: "asc" }] },
 *   });
 *   return data.map(({ attributes }) => attributes.name);
 * });
 *
 * // Calls the host when invoked.
 * export const load = () =>
 *   Effect.runPromise(sellable.pipe(Effect.provide(FetchHttpClient.layer)));
 * ```
 */
export const makeHttp = <const Options extends JsonApiClient.MakeOptions = object>(
  options?: Options,
): Effect.Effect<Http<JsonApiClient.DecodedErrors<Options>>, never, HttpClient.HttpClient> =>
  JsonApiClient.make(CatalogueApi, options);

/**
 * A client of the catalogue over RPC, on the protocol that the host serves
 * (`RpcClient.layerProtocolHttp`, with its serialization). An RPC that the
 * host doesn't serve is a defect.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import { FetchHttpClient } from "effect/http";
 * import { RpcClient, RpcSerialization } from "effect/rpc";
 * import * as CatalogueClient from "@thomasfosterau/effect-biz/catalogue/Client";
 *
 * const protocol = RpcClient.layerProtocolHttp({ url: "https://erp.example.com/rpc" }).pipe(
 *   Layer.provide([RpcSerialization.layerJson, FetchHttpClient.layer]),
 * );
 *
 * const units = Effect.gen(function* () {
 *   const client = yield* CatalogueClient.makeRpc;
 *   const { items } = yield* client["catalogue.unit.list"]({
 *     query: {},
 *     page: { limit: 20 },
 *   });
 *   return items.map(({ name }) => name);
 * });
 *
 * // Calls the host when invoked.
 * export const load = () =>
 *   Effect.runPromise(units.pipe(Effect.scoped, Effect.provide(protocol)));
 * ```
 */
export const makeRpc: Effect.Effect<Rpc, never, RpcClient.Protocol | Scope.Scope> =
  /* @__PURE__ */ RpcClient.make(AllCatalogueRpcs);
