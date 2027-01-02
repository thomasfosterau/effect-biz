# Invoicing, in your database

`@thomasfosterau/effect-biz-orm/invoicing/Invoicing` is a provider of [invoicing](../invoicing/README.md): it keeps it in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package.

## Example

`Invoicing.layer` provides its services, over the tables that `Invoicing.module` makes. `add` is the module's own example, which knows nothing of either:

```ts
import { Effect, Layer } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
import * as Invoicing from "@thomasfosterau/effect-biz-orm/invoicing/Invoicing";

const add = Effect.gen(function* () {
  const invoices = yield* Invoices.Invoices;
  const { id } = yield* invoices.create({ name: "Example" });
  yield* invoices.update(id, { name: "Another example" });
  const { items } = yield* invoices.find({ search: "another" });
  return items.length;
});

const layer = Invoicing.layer.pipe(
  Layer.provide([
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(Id.layer),
);

Effect.runPromise(
  Migrator.run([Foundation.module, Invoicing.module]).pipe(
    Effect.andThen(add),
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // 1
```

Run the migrations with those of the host's other modules, before anything uses the services ([Migrations](../sql/migrations.md)).
