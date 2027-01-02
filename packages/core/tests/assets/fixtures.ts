import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as Acquisitions from "@thomasfosterau/effect-biz/assets/Acquisitions";
import * as AssetFiles from "@thomasfosterau/effect-biz/assets/AssetFiles";
import * as Assets from "@thomasfosterau/effect-biz/assets/Assets";
import * as AssetsHttpApi from "@thomasfosterau/effect-biz/assets/HttpApi";
import * as AssetsRpc from "@thomasfosterau/effect-biz/assets/Rpc";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import { tenant } from "../catalogue/fixtures.ts";
import { signInTo, surfaces } from "../host.fixtures.ts";
import { implementationOf, StandIn } from "../provider.fixtures.ts";

/** Ana does everything; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-manages",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
    ],
    model: Authorization.model({ principals: ["User"], catalogues: [Assets.actions] }),
  }),
);

/** The services over a stand-in provider. */
const services = Layer.mergeAll(
  Layer.effect(
    Acquisitions.Acquisitions,
    Effect.flatMap(
      implementationOf<Acquisitions.Implementation>("Acquisitions"),
      Acquisitions.make,
    ),
  ),
  Layer.effect(
    Assets.Assets,
    Effect.flatMap(implementationOf<Assets.Implementation>("Assets"), Assets.make),
  ),
  Layer.effect(
    AssetFiles.AssetFiles,
    Effect.flatMap(implementationOf<AssetFiles.Implementation>("AssetFiles"), AssetFiles.make),
  ),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

/** A host that serves assets and their files. */
export const HostApi = HttpApi.make("host")
  .add(AssetsHttpApi.AssetGroup)
  .add(AssetsHttpApi.AcquisitionGroup)
  .add(AssetsHttpApi.AssetFileGroup);

/** Makes the requests that follow come from a user of the host's. */
export const signIn = (id: string) => signInTo(tenant)(Auth.Entity.ref("User", id));

/** The services over both surfaces. */
export const host = Layer.mergeAll(
  HttpApiBuilder.group(HostApi, "assets", (handlers) =>
    handlers.handleAll(AssetsHttpApi.handlers),
  ).pipe(HttpRouter.provideRequest(services)),
  HttpApiBuilder.group(HostApi, "asset-acquisitions", (handlers) =>
    handlers.handleAll(AssetsHttpApi.acquisitionHandlers),
  ).pipe(HttpRouter.provideRequest(services)),
  HttpApiBuilder.group(HostApi, "asset-files", (handlers) =>
    handlers.handleAll(AssetsHttpApi.fileHandlers),
  ).pipe(HttpRouter.provideRequest(services)),
  AssetsRpc.layer,
  AssetsRpc.layerAcquisitions,
  AssetsRpc.layerFiles,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** Every RPC of assets. */
export const rpcs = AssetsRpc.AssetRpcs.merge(AssetsRpc.AcquisitionRpcs, AssetsRpc.AssetFileRpcs);

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, ["assets", "asset-acquisitions", "asset-files"]),
    rpc: RpcTest.makeClient(rpcs),
  },
  { concurrency: 1 },
);
