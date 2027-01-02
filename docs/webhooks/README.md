# Outgoing webhooks

The endpoints that a tenant registers to be told of its events: a URL, which events go there, and the secret that they are signed with. To act on webhooks that others send to you, see [Incoming webhooks](../core/webhooks.md).

> [!NOTE]
> So far this module keeps the endpoints. Nothing sends webhooks to them yet.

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

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./webhooks/Destination` | Where a webhook may be sent, and what the host allows beyond that. |
| `./webhooks/WebhookEndpoint` | The `WebhookEndpoint` entity, whether it wants an event, and which secrets sign. |
| `./webhooks/WebhookEndpointEvent` | The domain events its commands record. |
| `./webhooks/WebhookEndpoints` | The service, its actions, and the `make` and `Implementation` of a provider. |
