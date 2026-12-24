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
import * as TicketsHttpApi from "../../src/service/HttpApi.ts";
import * as TicketsRpc from "../../src/service/Rpc.ts";
import { servicesOver, storesMemory, tenant } from "./fixtures.ts";

/** A host that serves staff and customers. */
export const HostApi = HttpApi.make("host")
  .add(TicketsHttpApi.StaffGroup)
  .add(TicketsHttpApi.CustomerGroup);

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

/** As {@link signIn}, for a host that forgets to name the principal. */
export const signInUnnamed = Effect.fn("signInUnnamed")(function* () {
  const signedIn = yield* SignedIn;
  yield* Ref.update(
    signedIn,
    Option.map(({ tenantId, companyId, actor }) => ({ tenantId, companyId, actor })),
  );
});

/** A user of the host's. */
export const user = (id: string) => Auth.Entity.ref("User", id);

/** The host's contact form. */
export const form = Auth.System.ref("contact-form");

const services = servicesOver(storesMemory);

/** The ticket services over both surfaces, in memory. */
export const host = Layer.mergeAll(
  Layer.mergeAll(
    HttpApiBuilder.group(HostApi, "tickets", (handlers) =>
      handlers.handleAll(TicketsHttpApi.staffHandlers),
    ),
    HttpApiBuilder.group(HostApi, "customer-tickets", (handlers) =>
      handlers.handleAll(TicketsHttpApi.customerHandlers),
    ),
  ).pipe(HttpRouter.provideRequest(services)),
  TicketsRpc.layerStaff,
  TicketsRpc.layerCustomer,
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

/** A typed client of each group, on each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, ["tickets", "customer-tickets"]),
    staffRpc: RpcTest.makeClient(TicketsRpc.StaffRpcs),
    customerRpc: RpcTest.makeClient(TicketsRpc.CustomerRpcs),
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

/** Sends a staff RPC as JSON over HTTP, as a client that no type holds. */
export const sendRpc = Effect.fn("sendRpc")(function* (tag: string, payload: Schema.Json) {
  const serve = yield* RpcServer.toHttpEffect(TicketsRpc.StaffRpcs);
  return yield* answerTo(
    serve,
    new Request("http://localhost/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: encodeJson([{ _tag: "Request", id: "1", tag, payload, headers: [] }]),
    }),
  );
});
