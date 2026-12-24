import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Api from "@thomasfosterau/effect-biz/Api";
import * as JsonApi from "@thomasfosterau/effect-biz/JsonApi";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Idempotency from "@thomasfosterau/effect-jsonapi/Idempotency";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as Schema from "effect/Schema";
import * as CrmHttpApi from "../../src/crm/HttpApi.ts";
import * as CrmRpc from "../../src/crm/Rpc.ts";
import { servicesOver, storesMemory, tenant } from "./fixtures.ts";

/** A host that serves every part of the CRM. */
export const HostApi = HttpApi.make("host")
  .add(CrmHttpApi.LeadGroup)
  .add(CrmHttpApi.LeadFormGroup)
  .add(CrmHttpApi.MarketingGroup)
  .add(CrmHttpApi.ActivityGroup)
  .add(CrmHttpApi.OpportunityGroup);

/** Who the next request is from; nobody until a test says. */
class SignedIn extends Context.Service<SignedIn, Ref.Ref<Option.Option<Api.Caller>>>()(
  "test/SignedIn",
) {}

const layerContext = Layer.effect(
  Api.RequestContext,
  Effect.map(SignedIn, (signedIn) => ({
    resolve: () =>
      Effect.flatMap(
        Ref.get(signedIn),
        Option.match({
          onNone: () => Effect.fail(new Api.Unauthenticated()),
          onSome: Effect.succeed,
        }),
      ),
  })),
).pipe(Layer.provideMerge(Layer.effect(SignedIn, Ref.make(Option.none()))));

/** Makes the requests that follow come from a principal of the current company. */
export const signIn = Effect.fn("signIn")(function* (principal: Auth.Entity.EntityRef) {
  const signedIn = yield* SignedIn;
  const { companyId } = yield* Tenancy.CompanyContext;
  const caller = {
    tenantId: tenant,
    companyId,
    actor: Authorization.toActor(principal),
    principal,
  };
  yield* Ref.set(signedIn, Option.some(caller));
});

/** A user of the host's. */
export const user = (id: string) => Auth.Entity.ref("User", id);

/** The host's web form. */
export const form = Auth.System.ref("web-form");

const services = servicesOver(storesMemory);

/** The CRM's services over both surfaces, in memory. */
export const host = Layer.mergeAll(
  Layer.mergeAll(
    HttpApiBuilder.group(HostApi, "leads", (handlers) =>
      handlers.handleAll(CrmHttpApi.leadHandlers),
    ),
    HttpApiBuilder.group(HostApi, "lead-forms", (handlers) =>
      handlers.handleAll(CrmHttpApi.leadFormHandlers),
    ),
    HttpApiBuilder.group(HostApi, "marketing", (handlers) =>
      handlers.handleAll(CrmHttpApi.marketingHandlers),
    ),
    HttpApiBuilder.group(HostApi, "activities", (handlers) =>
      handlers.handleAll(CrmHttpApi.activityHandlers),
    ),
    HttpApiBuilder.group(HostApi, "opportunities", (handlers) =>
      handlers.handleAll(CrmHttpApi.opportunityHandlers),
    ),
  ).pipe(HttpRouter.provideRequest(services)),
  CrmRpc.layerLeads,
  CrmRpc.layerLeadForm,
  CrmRpc.layerMarketing,
  CrmRpc.layerActivities,
  CrmRpc.layerOpportunities,
).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      JsonApi.layer,
      Api.layerRpc,
      JsonApi.layerIdempotency(Idempotency.memoryStore()),
    ),
  ),
  Layer.provideMerge(Layer.mergeAll(layerContext, services, RpcSerialization.layerJson)),
);

/** Every RPC of the CRM. */
export const rpcs = CrmRpc.LeadRpcs.merge(
  CrmRpc.LeadFormRpcs,
  CrmRpc.MarketingRpcs,
  CrmRpc.ActivityRpcs,
  CrmRpc.OpportunityRpcs,
);

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, [
      "leads",
      "lead-forms",
      "marketing",
      "activities",
      "opportunities",
    ]),
    rpc: RpcTest.makeClient(rpcs),
  },
  { concurrency: 1 },
);

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

/** The text of the answer to a web request that `serve` handles. */
const answerTo = <E, R>(
  serve: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
  request: Request,
) =>
  Effect.provideService(
    serve,
    HttpServerRequest.HttpServerRequest,
    HttpServerRequest.fromWeb(request),
  ).pipe(
    Effect.flatMap(
      (response) =>
        HttpClientResponse.fromWeb(
          HttpClientRequest.get(request.url),
          HttpServerResponse.toWeb(response),
        ).text,
    ),
  );

/** Sends an RPC as JSON over HTTP, as a client that no type holds. */
export const sendRpc = Effect.fn("sendRpc")(function* (tag: string, payload: Schema.Json) {
  const serve = yield* RpcServer.toHttpEffect(rpcs);
  return yield* answerTo(
    serve,
    new Request("http://localhost/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: encodeJson([{ _tag: "Request", id: "1", tag, payload, headers: [] }]),
    }),
  );
});
