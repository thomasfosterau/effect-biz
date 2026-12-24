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
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcTest from "effect/rpc/RpcTest";
import * as PurchasingHttpApi from "../../src/purchasing/HttpApi.ts";
import * as PurchasingRpc from "../../src/purchasing/Rpc.ts";
import { tenant } from "../catalogue/fixtures.ts";
import { servicesOver, storesMemory } from "./fixtures.ts";

/** A host that serves every part of purchasing. */
export const HostApi = HttpApi.make("host")
  .add(PurchasingHttpApi.RequisitionGroup)
  .add(PurchasingHttpApi.RequestGroup)
  .add(PurchasingHttpApi.OrderGroup)
  .add(PurchasingHttpApi.ReceivingGroup)
  .add(PurchasingHttpApi.SuggestionGroup);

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

const services = servicesOver(storesMemory);

/** The purchasing services over both surfaces, in memory. */
export const host = Layer.mergeAll(
  Layer.mergeAll(
    HttpApiBuilder.group(HostApi, "purchase-requisitions", (handlers) =>
      handlers.handleAll(PurchasingHttpApi.requisitionHandlers),
    ),
    HttpApiBuilder.group(HostApi, "requests-for-quotation", (handlers) =>
      handlers.handleAll(PurchasingHttpApi.requestHandlers),
    ),
    HttpApiBuilder.group(HostApi, "purchase-orders", (handlers) =>
      handlers.handleAll(PurchasingHttpApi.orderHandlers),
    ),
    HttpApiBuilder.group(HostApi, "purchase-receiving", (handlers) =>
      handlers.handleAll(PurchasingHttpApi.receivingHandlers),
    ),
    HttpApiBuilder.group(HostApi, "purchase-suggestions", (handlers) =>
      handlers.handleAll(PurchasingHttpApi.suggestionHandlers),
    ),
  ).pipe(HttpRouter.provideRequest(services)),
  PurchasingRpc.layerRequisitions,
  PurchasingRpc.layerRequests,
  PurchasingRpc.layerOrders,
  PurchasingRpc.layerReceiving,
  PurchasingRpc.layerSuggestions,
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

/** Every RPC of purchasing. */
export const rpcs = PurchasingRpc.RequisitionRpcs.merge(
  PurchasingRpc.RequestRpcs,
  PurchasingRpc.OrderRpcs,
  PurchasingRpc.ReceivingRpcs,
  PurchasingRpc.SuggestionRpcs,
);

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, [
      "purchase-requisitions",
      "requests-for-quotation",
      "purchase-orders",
      "purchase-receiving",
      "purchase-suggestions",
    ]),
    rpc: RpcTest.makeClient(rpcs),
  },
  { concurrency: 1 },
);
