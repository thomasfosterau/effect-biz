# Outgoing webhooks

Sends a tenant's events to the endpoints that it registers. Each endpoint is a URL, the types of event that go there, and the secret that they are signed with. What fails is tried again for about three days, and a log keeps every attempt. To act on webhooks that others send to you, see [Incoming webhooks](../core/webhooks.md). [Receiving these webhooks](receiving.md) is for whoever runs an endpoint.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { Effect } from "effect";
import * as WebhookEndpoints from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoints";

export const add = Effect.gen(function* () {
  const endpoints = yield* WebhookEndpoints.WebhookEndpoints;
  const { endpoint, secret } = yield* endpoints.create({
    url: "https://hooks.example.com/biz",
    description: "Warehouse",
    types: ["sales.*", "inventory.stock.moved"],
  });
  // Show `secret` to whoever runs the receiver: it is `Redacted`, so no log line has it.
  const { secret: next } = yield* endpoints.rotateSecret(endpoint.id);
  const { status } = yield* endpoints.disable(endpoint.id);
  return [status, String(secret), String(next)];
});

console.log(Effect.isEffect(add)); // true
```

It says nothing of who keeps them. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/webhooks.md) runs this same program.
- **Somewhere else.** Each service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## Who may do what

Whoever may create or update an endpoint can have the tenant's events sent to themselves, so give `webhook-endpoint:create` and `webhook-endpoint:update` with care. `webhook-endpoint:reveal` shows a signing secret, and `webhook-endpoint:rotate` replaces one and shows the new one.

## Sending

Two parts run in your server, beside your [dispatcher](../core/events.md):

- **`WebhookRoute`** is a subscriber of your dispatcher. It starts a delivery of each event to each endpoint that wants it.
- **`WebhookSender`** sends the deliveries that are due, over your `HttpClient`.

```ts
import { Effect, Layer, Schema } from "effect";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as Destination from "@thomasfosterau/effect-biz/webhooks/Destination";
import * as WebhookRoute from "@thomasfosterau/effect-biz/webhooks/WebhookRoute";
import * as WebhookSender from "@thomasfosterau/effect-biz/webhooks/WebhookSender";

const OrderConfirmed = DomainEvent.make(
  "sales.order.confirmed",
  Schema.Struct({ orderId: Schema.String }),
);

// What tenants may choose from. List your other subscribers beside it.
const dispatcher = Dispatcher.layer(
  Effect.all([WebhookRoute.make({ events: [OrderConfirmed] })], { concurrency: 1 }),
);

const resolver = Layer.succeed(Destination.HostResolver, {
  lookup: (name) =>
    Effect.tryPromise({
      try: async () => {
        const dns = await import("node:dns/promises");
        const found = await dns.lookup(name, { all: true });
        return found.map(({ address }) => address);
      },
      catch: () => new BizError.Unavailable({ service: "dns" }),
    }),
});

// Each polls until the layer's scope closes.
export const relays = Layer.mergeAll(
  dispatcher,
  WebhookSender.layer().pipe(Layer.provide(resolver)),
);
console.log(Layer.isLayer(relays)); // true
```

Where nothing runs for long, such as on Workers, use `layerOnDemand` of each, and call `drain` from a cron trigger.

- **What is sent** is a `POST` of the event in [CloudEvents JSON](../core/events.md#the-wire-format), with the headers of [Standard Webhooks](https://www.standardwebhooks.com). Personal data is redacted, but for the classes that you give the route's `reveal`.
- **At least once, in no certain order.** `webhook-id` is the event's id, the same on every attempt and replay, so a receiver can drop a repeat.
- **Give a plain `HttpClient`**, which neither retries nor follows redirects, and adds no credentials: each request goes to another party.
- **An answer with a 2xx status within 15 seconds** is a delivery. Anything else is a failure, a redirect too.

## What fails

A delivery is tried ten times: at once, then after 5 seconds, 5 minutes, 30 minutes, 2, 5, 10, 14, 20 and 24 hours, each up to a tenth longer. A receiver can ask for a longer wait with `retry-after`, a day at most.

An endpoint is turned off, with the event `webhooks.webhook-endpoint.disabled`, when:

- it answers 410: its status is then `gone`;
- a delivery was given up, and nothing else got through since that one started: its status is then `failing`.

Tell whoever owns the endpoint, by a subscriber of that event. `enable` turns it on again, for what happens from then on. What was still waiting when it was turned off is cancelled.

## The log

`WebhookDeliveries` is for a screen where people see what was sent: `find` has a tenant's deliveries, and each has its latest attempts, with the status, the time it took and the first 1,024 bytes of the answer. `replay` sends a settled one again, with every retry.

```ts
import { Effect } from "effect";
import * as WebhookDeliveries from "@thomasfosterau/effect-biz/webhooks/WebhookDeliveries";
import type * as WebhookEndpoint from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoint";

// Sends again what an endpoint was not sent, the latest first.
export const replayFailed = Effect.fnUntraced(function* (
  endpointId: WebhookEndpoint.WebhookEndpointId,
) {
  const deliveries = yield* WebhookDeliveries.WebhookDeliveries;
  const { items } = yield* deliveries.find({
    eq: { endpointId },
    in: { status: ["failed", "cancelled"] },
    sort: [{ field: "startedAt", direction: "desc" }],
  });
  yield* Effect.forEach(items, ({ id }) => deliveries.replay(id), { concurrency: 1 });

  return items.length;
});
console.log(typeof replayFailed); // "function"
```

A delivery holds the event that was sent, so `webhook-delivery:read` and `webhook-delivery:list` show events, and `webhook-delivery:replay` sends one again.

The log grows with every event. Call `purge` of `WebhookDeliveryQueue` every day with how long you keep it, such as `purge("30 days")`.

## Which events

`types` are patterns of event types, in which `*` stands for any text: `sales.*` is every event of sales, and `*` every event. A pattern that matches nothing is not refused, so check what people type against the events that you offer.

## Where a webhook may go

A tenant chooses the URL, and your server calls it. Without limits that would let a tenant reach your own network, such as a cloud's metadata service. So a URL must be `https`, with no user name or password, and its host must be public. A private, loopback, link-local or other reserved address is refused, however it is written.

To allow more, such as in development, provide `AllowedDestinations` to everything that saves or sends:

```ts
import { Effect, Result } from "effect";
import * as Destination from "@thomasfosterau/effect-biz/webhooks/Destination";

const inDevelopment: Destination.Allowed = { http: true, networks: ["127.0.0.0/8"] };

// Around your server's program.
export const run = Effect.provideService(Destination.AllowedDestinations, inDevelopment);

const url = "http://127.0.0.1:3000/hooks";
console.log(Result.isSuccess(Destination.parse(url, {}))); // false
console.log(Result.isSuccess(Destination.parse(url, inDevelopment))); // true
```

`Destination.check` also looks up the addresses of a host's name, with the `HostResolver` that you provide, and refuses a name if any of them is not public. A name can still change its address between that check and the connection. To rule that out, send through a proxy or a firewall that refuses your private networks.

## Replacing a secret

`rotateSecret` makes a new secret. For a day, or the `overlap` that you give (7 days at most), webhooks are signed with both, so that the receiver can change over. For a secret that has leaked, give an overlap of zero: the old one is deleted at once.

## Over the web

`./webhooks/HttpApi` and `./webhooks/Rpc` serve all of this over [JSON:API and RPC](../core/api.md), for the screens where people manage endpoints and read the log. `./webhooks/HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer.

```ts
import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
import * as WebhooksHttpApi from "@thomasfosterau/effect-biz/webhooks/HttpApi";

// The host's API, with webhooks among its groups.
const HostApi = HttpApi.make("host").add(WebhooksHttpApi.WebhooksGroup);

export const WebhooksLive = HttpApiBuilder.group(HostApi, "webhooks", (handlers) =>
  handlers.handleAll(WebhooksHttpApi.webhooksHandlers),
);

console.log("/webhook-deliveries/{id}/replay" in OpenApi.fromApi(HostApi).paths); // true
```

- **Three answers hold a signing secret**: of `endpoint.create`, `endpoint.rotate-secret` and `endpoint.reveal-secret`, in `meta.secret` over HTTP. Keep them out of caches and of any log of responses.
- **`endpoint.create` takes no `Idempotency-Key`**, as your store of answers would then hold the secret. Before trying one again that got no answer, look whether the endpoint is there.
- **A list can't be filtered by URL**, which can hold a token, and would then be in the address of the request.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./webhooks/Destination` | Where a webhook may be sent, and what the host allows beyond that. |
| `./webhooks/HttpApi` | The JSON:API group and its handlers. |
| `./webhooks/Rpc` | The RPC group and its handlers. |
| `./webhooks/WebhookDeliveries` | The delivery log and replay: the service, its actions, and the `make` and `Implementation` of a provider. |
| `./webhooks/WebhookDelivery` | The `WebhookDelivery` entity, and the rules of when it is tried again. |
| `./webhooks/WebhookDeliveryQueue` | The port between the route and the sender, which a provider implements, and `purge`. |
| `./webhooks/WebhookEndpoint` | The `WebhookEndpoint` entity, whether it wants an event, and which secrets sign. |
| `./webhooks/WebhookEndpointEvent` | The domain events its commands record. |
| `./webhooks/WebhookEndpoints` | The service, its actions, and the `make` and `Implementation` of a provider. |
| `./webhooks/WebhookRoute` | The subscriber that starts the deliveries. |
| `./webhooks/WebhookSender` | Sends them, as a relay or on demand. |
