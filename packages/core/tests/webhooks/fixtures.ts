import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as WebhooksHttpApi from "@thomasfosterau/effect-biz/webhooks/HttpApi";
import * as WebhooksRpc from "@thomasfosterau/effect-biz/webhooks/Rpc";
import * as WebhookDeliveries from "@thomasfosterau/effect-biz/webhooks/WebhookDeliveries";
import * as WebhookEndpoints from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoints";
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
        id: "ana-webhooks",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
    ],
    model: Authorization.model({
      principals: ["User"],
      catalogues: [WebhookEndpoints.actions, WebhookDeliveries.actions],
    }),
  }),
);

/** The services over a stand-in provider. */
const services = Layer.mergeAll(
  Layer.effect(
    WebhookEndpoints.WebhookEndpoints,
    Effect.flatMap(
      implementationOf<WebhookEndpoints.Implementation>("WebhookEndpoints"),
      WebhookEndpoints.make,
    ),
  ),
  Layer.effect(
    WebhookDeliveries.WebhookDeliveries,
    Effect.flatMap(
      implementationOf<WebhookDeliveries.Implementation>("WebhookDeliveries"),
      WebhookDeliveries.make,
    ),
  ),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

/** A host that serves webhooks. */
export const HostApi = HttpApi.make("host").add(WebhooksHttpApi.WebhooksGroup);

/** Makes the requests that follow come from a user of the current company. */
export const signIn = (id: string) => signInTo(tenant)(Auth.Entity.ref("User", id));

/** The services over both surfaces. */
export const host = Layer.merge(
  HttpApiBuilder.group(HostApi, "webhooks", (handlers) =>
    handlers.handleAll(WebhooksHttpApi.webhooksHandlers),
  ).pipe(HttpRouter.provideRequest(services)),
  WebhooksRpc.layer,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** Every RPC of webhooks. */
export const rpcs = WebhooksRpc.WebhooksRpcs;

/** A typed client of each surface. */
export const clients = Effect.all(
  { http: Testing.httpClient(HostApi, ["webhooks"]), rpc: RpcTest.makeClient(rpcs) },
  { concurrency: 1 },
);
