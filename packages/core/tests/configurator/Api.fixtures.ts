import * as Auth from "@thomasfosterau/effect-auth";
import type * as ConfigurableProducts from "@thomasfosterau/effect-biz/configurator/ConfigurableProducts";
import type * as Configurator from "@thomasfosterau/effect-biz/configurator/Configurator";
import * as ConfiguratorHttpApi from "@thomasfosterau/effect-biz/configurator/HttpApi";
import * as ConfiguratorRpc from "@thomasfosterau/effect-biz/configurator/Rpc";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import { tenant } from "../catalogue/fixtures.ts";
import { signInTo, surfaces } from "../host.fixtures.ts";

/** A host that serves the configurator. */
export const HostApi = HttpApi.make("host").add(ConfiguratorHttpApi.ConfiguratorGroup);

/** Makes the requests that follow come from a principal of the current company. */
export const signIn = signInTo(tenant);

/** A user of the host's. */
export const user = (id: string) => Auth.Entity.ref("User", id);

/** Every service of the configurator. */
type Services = ConfigurableProducts.ConfigurableProducts | Configurator.Configurator;

/** The services over both surfaces. */
export const hostOver = <A, E>(services: Layer.Layer<Services | A, E>) =>
  Layer.merge(
    HttpApiBuilder.group(HostApi, "configurator", (handlers) =>
      handlers.handleAll(ConfiguratorHttpApi.configuratorHandlers),
    ).pipe(HttpRouter.provideRequest(services)),
    ConfiguratorRpc.layer,
  ).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** Every RPC of the configurator. */
export const rpcs = ConfiguratorRpc.ConfiguratorRpcs;

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, ["configurator"]),
    rpc: RpcTest.makeClient(rpcs),
  },
  { concurrency: 1 },
);
