import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as ImportsHttpApi from "@thomasfosterau/effect-biz/imports/HttpApi";
import * as ImportJobs from "@thomasfosterau/effect-biz/imports/ImportJobs";
import * as ImportMappings from "@thomasfosterau/effect-biz/imports/ImportMappings";
import * as ImportReferences from "@thomasfosterau/effect-biz/imports/ImportReferences";
import * as ImportsRpc from "@thomasfosterau/effect-biz/imports/Rpc";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import { tenant } from "../catalogue/fixtures.ts";
import { signInTo, surfaces } from "../host.fixtures.ts";
import { implementationOf, StandIn } from "../provider.fixtures.ts";

/** Ana does everything; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-imports",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
    ],
    model: Authorization.model({
      principals: ["User"],
      catalogues: [ImportJobs.actions, ImportMappings.actions, ImportReferences.actions],
    }),
  }),
);

/** The services over a stand-in provider. */
const services = Layer.mergeAll(
  Layer.effect(
    ImportJobs.ImportJobs,
    Effect.flatMap(
      implementationOf<ImportJobs.Implementation>("ImportJobs", ["importers"]),
      ImportJobs.make,
    ),
  ),
  Layer.effect(
    ImportMappings.ImportMappings,
    Effect.flatMap(
      implementationOf<ImportMappings.Implementation>("ImportMappings"),
      ImportMappings.make,
    ),
  ),
  Layer.effect(
    ImportReferences.ImportReferences,
    Effect.flatMap(
      implementationOf<ImportReferences.Implementation>("ImportReferences"),
      ImportReferences.make,
    ),
  ),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

/** A host that serves imports. */
export const HostApi = HttpApi.make("host").add(ImportsHttpApi.ImportsGroup);

/** Makes the requests that follow come from a user of the current company. */
export const signIn = (id: string) => signInTo(tenant)(Auth.Entity.ref("User", id));

/** The services over both surfaces. */
export const host = Layer.merge(
  HttpApiBuilder.group(HostApi, "imports", (handlers) =>
    handlers.handleAll(ImportsHttpApi.importsHandlers),
  ).pipe(HttpRouter.provideRequest(services)),
  ImportsRpc.layer,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** Every RPC of imports. */
export const rpcs = ImportsRpc.ImportsRpcs;

/** A typed client of each surface. */
export const clients = Effect.all(
  { http: Testing.httpClient(HostApi, ["imports"]), rpc: RpcTest.makeClient(rpcs) },
  { concurrency: 1 },
);
