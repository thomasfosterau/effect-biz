# Payment terms, in your database

`@thomasfosterau/effect-biz-orm/payment-terms/PaymentTerms` is a provider of [payment terms](../payment-terms/README.md): it keeps them in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package.

## Example

`PaymentTerms.layer` provides its services, over the tables that `PaymentTerms.module` makes. `deposit` is the module's own example, which knows nothing of either:

```ts
import { BigDecimal, Effect, Layer } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as Storage from "@thomasfosterau/effect-biz-orm/payment-terms/PaymentTerms";

const deposit = Effect.gen(function* () {
  const terms = yield* PaymentTerms.PaymentTerms;
  yield* terms.create({
    code: "DEPOSIT30",
    name: "30% now, and the rest 30 days from the end of the month",
    instalments: [
      { parts: 30, due: { _tag: "Days", days: 0 } },
      { parts: 70, due: { _tag: "EndOfMonth", days: 30 } },
    ],
  });
  const { instalments } = yield* terms.schedule({
    code: "DEPOSIT30",
    on: CalendarDate.CalendarDate.make("2026-06-10"),
    total: Money.make(Decimal.make("99.99"), Currency.make("AUD")),
  });
  return instalments.map(({ dueOn, amount }) => `${dueOn} ${BigDecimal.format(amount.amount)}`);
});

const layer = Storage.layer.pipe(
  Layer.provide([
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(Id.layer),
);

Effect.runPromise(
  Migrator.run([Foundation.module, Storage.module]).pipe(
    Effect.andThen(deposit),
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // [ '2026-06-10 30', '2026-07-30 69.99' ]
```

Run the migrations with those of the host's other modules, before anything uses the services ([Migrations](../sql/migrations.md)).

## How it is kept

- **One row for each terms**, in `effect_biz_payment_terms`, with the instalments as JSON.
- **A code** is one terms' alone within a tenant, whatever its case and even once they are archived: a unique index holds it.
- **Schedules** are worked out when they are asked for, and never stored.
- **Ids** are UUIDs. Any other is `NotFound`.
