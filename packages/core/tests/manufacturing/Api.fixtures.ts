import * as Auth from "@thomasfosterau/effect-auth";
import type * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import * as ManufacturingHttpApi from "@thomasfosterau/effect-biz/manufacturing/HttpApi";
import * as ManufacturingRpc from "@thomasfosterau/effect-biz/manufacturing/Rpc";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import { tenant } from "../catalogue/fixtures.ts";
import { signInTo, surfaces } from "../host.fixtures.ts";

/** A host that serves bills of materials. */
export const HostApi = HttpApi.make("host").add(ManufacturingHttpApi.BillGroup);

/** Makes the requests that follow come from a principal of the current company. */
export const signIn = signInTo(tenant);

/** A user of the host's. */
export const user = (id: string) => Auth.Entity.ref("User", id);

/** The service over both surfaces. */
export const hostOver = <A, E>(services: Layer.Layer<BillsOfMaterials.BillsOfMaterials | A, E>) =>
  Layer.merge(
    HttpApiBuilder.group(HostApi, "manufacturing", (handlers) =>
      handlers.handleAll(ManufacturingHttpApi.handlers),
    ).pipe(HttpRouter.provideRequest(services)),
    ManufacturingRpc.layer,
  ).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** Every RPC of manufacturing. */
export const rpcs = ManufacturingRpc.BillRpcs;

/** A typed client of each surface. */
export const clients = Effect.all(
  { http: Testing.httpClient(HostApi, ["manufacturing"]), rpc: RpcTest.makeClient(rpcs) },
  { concurrency: 1 },
);
