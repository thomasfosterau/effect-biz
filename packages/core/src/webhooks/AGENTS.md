# `@thomasfosterau/effect-biz/webhooks`

Outgoing webhooks: the endpoints that a tenant registers to be told of its events, their signing secrets, and the sending, with its log. Guide: [`docs/webhooks/`](../../../../docs/webhooks/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `packages/orm/src/webhooks/` is the provider that stores it, and nothing here may need it.

Imports only core's foundation (`packages/core/src/*.ts`) and effect-auth, an optional peer of core that this module needs. `./HttpApi` needs effect-jsonapi too, so it and `./Rpc` are not in the barrel.

## Invariants

- **`make` validates and authorises**, and a provider does neither.
- **An event carries an id and a status**, never the URL, which can hold a token. No error repeats a URL either.
- **A webhook goes only where `./Destination` allows**: the public internet over HTTPS, unless the host opts into more with `AllowedDestinations`. `make` checks a URL's form as it is saved; `Destination.check` also looks its name up, and runs before every attempt.
- **A signing secret is in the host's `SecretStore` alone**, and an endpoint holds references. `create`, `rotateSecret` and `revealSecret` give the secret, each under a permission of its own, and nothing else does.
- **No store of answers holds a secret**: over HTTP, `endpoint.create` takes no `Idempotency-Key`.
- **A secret that was replaced signs until its overlap ends** (`WebhookEndpoint.signingAt`), and is deleted from the store by the next replacement, not as the overlap ends. One that is replaced with no overlap is deleted at once.
- **`WebhookEndpoint.wants` is the only rule of who gets an event.**

- **An event goes from the host's outbox to the queue, and from there to the receiver.** `WebhookRoute` is a route of `Forwarding`, which redacts personal data. It sends nothing, so that one slow receiver holds up no other.
- **`WebhookDelivery` has the rules of sending** (`attempted`, `isDue`, `verdictOf`), and a provider only stores what they say. No delivery records an event, or a webhook about a webhook would never end: only turning an endpoint off does.
- **One attempt is one request, to the address that was checked**: no redirect is followed, and no trace header or URL leaves in a span.
- **The sender uses the client, the stores and the rules it was built with**, never its caller's.
- **What is no fault of the receiver is no attempt**: a store that can't be reached leaves the delivery due again when its lease ends.

## Terms

- **Webhook endpoint**: a URL that some of a tenant's events are sent to. It can be turned off, by a person or by its failures.
- **Type pattern**: which events an endpoint gets, as `Forwarding.matches` reads it.
- **Overlap**: how long a replaced secret signs beside the new one.
- **Webhook delivery**: one event for one endpoint, with its attempts. It is settled once it is delivered, given up or cancelled.
- **Replay**: a settled delivery that is sent again, under the same `webhook-id`.
