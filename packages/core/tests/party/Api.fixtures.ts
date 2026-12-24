import * as Auth from "@thomasfosterau/effect-auth";
import * as Api from "@thomasfosterau/effect-biz/Api";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as JsonApi from "@thomasfosterau/effect-biz/JsonApi";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Idempotency from "@thomasfosterau/effect-jsonapi/Idempotency";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Layer from "effect/Layer";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcTest from "effect/rpc/RpcTest";
import * as PartiesHttpApi from "../../src/party/HttpApi.ts";
import * as PartiesRpc from "../../src/party/Rpc.ts";
import { layerWith, tenant } from "./fixtures.ts";
import { memory } from "./stores.ts";

/** A host that serves the parties. */
export const HostApi = HttpApi.make("host").add(PartiesHttpApi.PartyGroup);

const ana = Auth.Entity.ref("User", "ana");

/** Who every request is from. */
const caller: Api.Caller = {
  tenantId: tenant,
  companyId: Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1"),
  actor: Authorization.toActor(ana),
  principal: ana,
};

/** The party services over both surfaces, in memory, for a caller whom the authoriser decides on. */
export const hostWith = (authorizer: Layer.Layer<Auth.Authorizer.Authorizer>) => {
  const services = layerWith(authorizer).pipe(Layer.provideMerge(memory.layer));
  return Layer.merge(
    HttpApiBuilder.group(HostApi, "parties", (handlers) =>
      handlers.handleAll(PartiesHttpApi.partyHandlers),
    ).pipe(HttpRouter.provideRequest(services)),
    PartiesRpc.layer,
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        JsonApi.layer,
        Api.layerRpc,
        RpcSerialization.layerJson,
        JsonApi.layerIdempotency(Idempotency.memoryStore()),
      ),
    ),
    Layer.provideMerge(Layer.merge(Api.layerCaller(caller), services)),
  );
};

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Effect.map(Testing.httpClient(HostApi, ["parties"]), ({ parties }) => parties),
    rpc: RpcTest.makeClient(PartiesRpc.PartyRpcs),
  },
  { concurrency: 1 },
);
