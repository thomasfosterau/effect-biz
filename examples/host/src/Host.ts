/**
 * The whole host: every module's services, both of their web surfaces, and the
 * event relay, on whichever database and HTTP server it is given.
 */
import type * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as Api from "@thomasfosterau/effect-biz/Api";
import * as JsonApi from "@thomasfosterau/effect-biz/JsonApi";
import * as Idempotency from "@thomasfosterau/effect-jsonapi/Idempotency";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpApiScalar from "effect/http-api/HttpApiScalar";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Events from "./Events.ts";
import * as HttpApis from "./HttpApis.ts";
import * as Rpcs from "./Rpcs.ts";
import * as Services from "./Services.ts";

/** Turns each request into its caller, and answers a repeated `Idempotency-Key` from memory. */
const middleware = Layer.mergeAll(
  JsonApi.layer,
  Api.layerRpc,
  // For one process: several need a store they share, which also lasts.
  JsonApi.layerIdempotency(Idempotency.memoryStore()),
);

const http = HttpApiBuilder.layer(HttpApis.HostApi, { openapiPath: "/openapi.json" }).pipe(
  Layer.provide(HttpApis.layerHandlers),
  HttpRouter.provideRequest(Services.layer),
);

const rpc = RpcServer.layerHttp({ group: Rpcs.HostRpcs, path: "/rpc", protocol: "http" }).pipe(
  Layer.provide([Rpcs.layerHandlers, RpcSerialization.layerJson]),
);

/** The routes: `/docs`, `/openapi.json`, `/rpc` and each module's own. */
const routes = Layer.mergeAll(http, rpc, HttpApiScalar.layer(HttpApis.HostApi, { path: "/docs" }));

/** The host, which also gives the services to whatever runs beside it. */
export const layer = (options?: Dispatcher.Options) =>
  Layer.merge(HttpRouter.serve(routes.pipe(Layer.provide(middleware))), Events.layer(options)).pipe(
    Layer.provideMerge(Services.layer),
  );
