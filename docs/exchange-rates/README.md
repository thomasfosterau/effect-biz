# Exchange rates

The exchange rates that a tenant converts at, and who said so: entered by hand or imported from a published source. Pricing, stock and the ledger use them through core's [`ExchangeRates`](../core/exact-numbers.md#exchange-rates) port.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { BigDecimal, Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Rate from "@thomasfosterau/effect-biz/Rate";
import * as RateEntries from "@thomasfosterau/effect-biz/exchange-rates/RateEntries";

const pair = { from: Currency.make("AUD"), to: Currency.make("USD") };
const on = CalendarDate.CalendarDate.make("2026-06-30");
const rate = (value: string) => new Rate.Rate({ value: Decimal.make(value) });

export const correct = Effect.gen(function* () {
  const rates = yield* RateEntries.RateEntries;
  yield* rates.enter({ ...pair, on, rate: rate("0.6152") });
  yield* rates.enter({ ...pair, on, rate: rate("0.6512") }); // the digits were swapped
  const used = yield* rates.rate({ ...pair, on: CalendarDate.addDays(on, 1) });
  return `${BigDecimal.format(used.rate.value)} of ${used.on}, ${used.source}`;
});

console.log(Effect.isEffect(correct)); // true
```

It says nothing of who keeps them. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1, and answers core's port from them. [Its guide](../orm/exchange-rates.md) runs this same program.
- **Somewhere else.** The service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## Entries

A `RateEntry` never changes. Entering a rate for the same currencies and day again corrects it: the last entry counts from then on. Documents keep the rate they converted at, and the entry it came from is still there.

`rate` answers with the last entry for the latest day by the one asked for, in either direction, and never through a third currency. With none it fails with `core.no-exchange-rate`. A rate from long ago still counts, so check its `on` where that matters.

## Importing (`./RateSource`)

`import` asks the host's `RateSource` for the rates published for one day, and enters those it had not said before. Importing a day again changes nothing, unless the source has changed what it says. A rate that somebody corrected by hand stays corrected.

A `RateSource` gives a day's rates, and none for a day without any. `RateSource.layerNone` is for a tenant that enters its rates by hand: `import` is then `Unsupported`. Nothing imports on a timer, so schedule it. [`au/ReserveBank`](../au/README.md#exchange-rates-aureservebank) is one, of the Reserve Bank of Australia's rates.

```ts
import { Effect, Layer } from "effect";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Rate from "@thomasfosterau/effect-biz/Rate";
import * as RateSource from "@thomasfosterau/effect-biz/exchange-rates/RateSource";

// Ask your bank here, and fail with `BizError.Unavailable` when it doesn't answer.
export const bank = Layer.succeed(RateSource.RateSource, {
  published: (on) =>
    Effect.succeed([
      new ExchangeRate.ExchangeRate({
        from: Currency.make("AUD"),
        to: Currency.make("USD"),
        rate: new Rate.Rate({ value: Decimal.make("0.6512") }),
        on,
        source: "Example Bank",
      }),
    ]),
});

console.log(Layer.isLayer(bank)); // true
```

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./exchange-rates/RateEntries` | The service, its `actions`, and the `make` and `Implementation` of a provider. |
| `./exchange-rates/RateEntry` | The `RateEntry` entity, the commands' inputs, and which published rates are news. |
| `./exchange-rates/RateEntryEvent` | `exchange-rates.rate-entry.entered`, and the `auditTrail` list for `AuditTrail.subscriber`. |
| `./exchange-rates/RateSource` | The port that publishes rates to import, which the host answers. |
| `./exchange-rates/HttpApi`, `./exchange-rates/Rpc` | The service over [JSON:API and RPC](../core/api.md). `./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer. |
