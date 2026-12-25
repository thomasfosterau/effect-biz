import * as Auth from "@thomasfosterau/effect-auth";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as LedgerHttpApi from "../../src/ledger/HttpApi.ts";
import * as LedgerRpc from "../../src/ledger/Rpc.ts";
import { tenant } from "../catalogue/fixtures.ts";
import { signInTo, surfaces } from "../host.fixtures.ts";
import * as Fixtures from "./fixtures.ts";
import { layerMappings, layerMemory } from "./provider.ts";

/** A host that serves the ledger. */
export const HostApi = HttpApi.make("host").add(LedgerHttpApi.LedgerGroup);

/** Makes the requests that follow come from a user of the current company. */
export const signIn = (id: string) => signInTo(tenant)(Auth.Entity.ref("User", id));

const services = layerMappings.pipe(
  Layer.provideMerge(layerMemory()),
  Layer.provideMerge(Fixtures.host),
);

/** The ledger services over both surfaces, in memory. */
export const host = Layer.mergeAll(
  HttpApiBuilder.group(HostApi, "ledger", (handlers) =>
    handlers.handleAll(LedgerHttpApi.ledgerHandlers),
  ).pipe(HttpRouter.provideRequest(services)),
  LedgerRpc.layer,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, ["ledger"]),
    rpc: RpcTest.makeClient(LedgerRpc.LedgerRpcs),
  },
  { concurrency: 1 },
);
