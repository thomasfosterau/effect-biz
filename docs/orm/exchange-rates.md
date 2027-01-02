# Exchange rates, in your database

`@thomasfosterau/effect-biz-orm/exchange-rates/ExchangeRates` is a provider of [exchange rates](../exchange-rates/README.md): it keeps them in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package.

## Example

`ExchangeRates.layer` provides its services, over the tables that `ExchangeRates.module` makes. `correct` is the module's own example, which knows nothing of either:

```ts
import { BigDecimal, Effect, Layer } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Rate from "@thomasfosterau/effect-biz/Rate";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as RateEntries from "@thomasfosterau/effect-biz/exchange-rates/RateEntries";
import * as RateSource from "@thomasfosterau/effect-biz/exchange-rates/RateSource";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as ExchangeRates from "@thomasfosterau/effect-biz-orm/exchange-rates/ExchangeRates";

const pair = { from: Currency.make("AUD"), to: Currency.make("USD") };
const on = CalendarDate.CalendarDate.make("2026-06-30");
const rate = (value: string) => new Rate.Rate({ value: Decimal.make(value) });

const correct = Effect.gen(function* () {
  const rates = yield* RateEntries.RateEntries;
  yield* rates.enter({ ...pair, on, rate: rate("0.6152") });
  yield* rates.enter({ ...pair, on, rate: rate("0.6512") }); // the digits were swapped
  const used = yield* rates.rate({ ...pair, on: CalendarDate.addDays(on, 1) });
  return `${BigDecimal.format(used.rate.value)} of ${used.on}, ${used.source}`;
});

const layer = ExchangeRates.layer.pipe(
  Layer.provide([
    RateSource.layerNone, // every rate is entered by hand: give a source to import from
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(Id.layer),
);

Effect.runPromise(
  Migrator.run([Foundation.module, ExchangeRates.module]).pipe(
    Effect.andThen(correct),
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // 0.6512 of 2026-06-30, manual
```

Run the migrations with those of the host's other modules, before anything uses the services ([Migrations](../sql/migrations.md)).

## For the other modules

`ExchangeRates.layer` also provides core's `ExchangeRates` port, so provide it to whatever converts: `Catalogue.layer`, `Inventory.layer` and `Ledger.layer`. It takes the place of `ExchangeRate.layer([...])`. The port authorises nothing itself, as what asks it has been authorised.

## How it is kept

- **One row for each entry**, in `effect_biz_exchange_rates`. No row is changed or removed.
- **Two entries at once** for the same currencies and day each get their own place: a unique index refuses the second, which is decided again.
- **An import** is one commit: all of the day's rates that are news, or none.
- **Ids** are UUIDs. Any other is `NotFound`.
