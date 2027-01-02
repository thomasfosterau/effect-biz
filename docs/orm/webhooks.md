# Webhooks, in your database

`@thomasfosterau/effect-biz-orm/webhooks/Webhooks` is a provider of [outgoing webhooks](../webhooks/README.md): it keeps the endpoints and the log of deliveries in Postgres, SQLite or Cloudflare D1, and the signing secrets in your [`SecretStore`](../core/secrets.md).

Install `@thomasfosterau/effect-auth` too, an optional peer of the package.

## Example

`Webhooks.layer` provides its services, over the tables that `Webhooks.module` makes. `add` is the module's own example, which knows nothing of either:

```ts
import { Effect, Layer } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as SecretStore from "@thomasfosterau/effect-biz/SecretStore";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as WebhookEndpoints from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoints";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as Webhooks from "@thomasfosterau/effect-biz-orm/webhooks/Webhooks";

const add = Effect.gen(function* () {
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

const layer = Webhooks.layer.pipe(
  Layer.provide([
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provide(SecretStore.layerMemory), // your own store of secrets instead
  Layer.provideMerge(Id.layer),
);

Effect.runPromise(
  Migrator.run([Foundation.module, Webhooks.module]).pipe(
    Effect.andThen(add),
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // ["disabled", "<redacted>", "<redacted>"]
```

Run the migrations with those of the host's other modules, before anything uses the services ([Migrations](../sql/migrations.md)).

A secret that was replaced stays in your `SecretStore` after its overlap has ended, until the next replacement, though it signs nothing. When the store can't be reached to delete one, the replacement still succeeds, and a warning in the log has the reference that is left.

`Webhooks.layer` also provides `WebhookDeliveryQueue`, which the [route and the sender](../webhooks/README.md#sending) need. Run as many senders as you like over one database: each delivery is claimed by one at a time. `webhook_queue` is the one table that is read across tenants, and it holds ids and times alone.
