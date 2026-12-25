# `@thomasfosterau/effect-biz/exchange-rates`

Exchange rates: what a tenant converted at and who said so, entered by hand or imported from a published source, for pricing and finance. Guide: [`docs/exchange-rates/`](../../../../docs/exchange-rates/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `packages/orm/src/exchange-rates/` is the provider that stores it, and nothing here may need it.

Imports only core's foundation (`packages/core/src/*.ts`) and effect-auth, an optional peer of core that this module needs.

## Invariants

- **`make` validates and authorises**, and a provider does neither.
- **An event carries the id, the currencies, the day and the source**: whoever needs the rate reads the entry.
- **An entry never changes and is never removed.** A correction is another entry for the same currencies and day, with the next `sequence`, and the last counts.
- **Importing a day again changes nothing** unless its source has: `RateEntry.unsaid` compares with what the same source said last, so that a correction by hand stays.
- **The source is asked outside the unit of work**, and only `make` asks it: a provider gets what was published.
- **A provider answers core's `ExchangeRates` port too**, by `ExchangeRate.answer`, so that every one finds the same rate. The port authorises nothing: what converts has been authorised itself.
- **A method added to `RateEntries` goes to `./HttpApi` and `./Rpc` too**, which stay out of the barrel.

## Terms

- **Rate entry** — a rate from one currency to another on a day, as somebody or some source said it.
- **Source** — who says so: `manual`, unless the entry names another.
- **Rate source** — the port that publishes a day's rates, to import.
