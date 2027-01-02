import * as Auth from "@thomasfosterau/effect-auth";
import * as PartiesHttpApi from "@thomasfosterau/effect-biz/party/HttpApi";
import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as PartiesRpc from "@thomasfosterau/effect-biz/party/Rpc";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import { sendRpcTo, signInTo, surfaces } from "../host.fixtures.ts";
import { tenant } from "./fixtures.ts";

/** A host that serves the parties. */
export const HostApi = HttpApi.make("host").add(PartiesHttpApi.PartyGroup);

/** Makes the requests that follow come from a principal of the current company. */
export const signIn = signInTo(tenant);

/** A user of the host's. */
export const user = (id: string) => Auth.Entity.ref("User", id);

/** The services of parties over both surfaces. */
export const hostOver = <A, E>(services: Layer.Layer<Parties.Parties | Profiles.Profiles | A, E>) =>
  Layer.merge(
    HttpApiBuilder.group(HostApi, "parties", (handlers) =>
      handlers.handleAll(PartiesHttpApi.partyHandlers),
    ).pipe(HttpRouter.provideRequest(services)),
    PartiesRpc.layer,
  ).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** Every RPC of parties. */
export const rpcs = PartiesRpc.PartyRpcs;

/** A typed client of each surface. */
export const clients = Effect.all(
  { http: Testing.httpClient(HostApi, ["parties"]), rpc: RpcTest.makeClient(rpcs) },
  { concurrency: 1 },
);

/** Sends an RPC as JSON over HTTP, as a client that no type holds. */
export const sendRpc = sendRpcTo(rpcs);
