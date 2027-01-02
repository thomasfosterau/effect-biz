# `@thomasfosterau/effect-biz/webhooks`

Outgoing webhooks: the endpoints that a tenant registers to be told of its events, and their signing secrets. Guide: [`docs/webhooks/`](../../../../docs/webhooks/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `packages/orm/src/webhooks/` is the provider that stores it, and nothing here may need it.

Imports only core's foundation (`packages/core/src/*.ts`) and effect-auth, an optional peer of core that this module needs.

## Invariants

- **`make` validates and authorises**, and a provider does neither.
- **An event carries an id and a status**, never the URL, which can hold a token. No error repeats a URL either.
- **A webhook goes only where `./Destination` allows**: the public internet over HTTPS, unless the host opts into more with `AllowedDestinations`. `make` checks a URL's form as it is saved; `Destination.check` also looks its name up, and runs before every attempt.
- **A signing secret is in the host's `SecretStore` alone**, and an endpoint holds references. `create`, `rotateSecret` and `revealSecret` give the secret, each under a permission of its own, and nothing else does.
- **A secret that was replaced signs until its overlap ends** (`WebhookEndpoint.signingAt`), and is deleted from the store by the next replacement, not as the overlap ends. One that is replaced with no overlap is deleted at once.
- **`WebhookEndpoint.wants` is the only rule of who gets an event.**

## Terms

- **Webhook endpoint**: a URL that some of a tenant's events are sent to. It can be turned off, by a person or by its failures.
- **Type pattern**: which events an endpoint gets, as `Forwarding.matches` reads it.
- **Overlap**: how long a replaced secret signs beside the new one.
