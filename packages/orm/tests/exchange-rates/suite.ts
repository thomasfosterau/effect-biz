import { layer } from "@effect/vitest";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as RateEntries from "@thomasfosterau/effect-biz/exchange-rates/RateEntries";
import * as RateEntryEvent from "@thomasfosterau/effect-biz/exchange-rates/RateEntryEvent";
import * as RateSource from "@thomasfosterau/effect-biz/exchange-rates/RateSource";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Rate from "@thomasfosterau/effect-biz/Rate";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz/sql/SqlCompanies";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import * as Catalogue from "../../src/catalogue/Catalogue.ts";
import * as SupplierCosts from "../../src/catalogue/SupplierCosts.ts";
import * as Fixtures from "../catalogue/fixtures.ts";
import * as ExchangeRates from "../../src/exchange-rates/ExchangeRates.ts";
import type { Database, On } from "../databases.ts";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";

const { as, AUD, day, decimal, money, otherTenant, takeEvents, unit } = Fixtures;
const USD = Currency.make("USD");
const NZD = Currency.make("NZD");

const published = (to: Currency.CurrencyCode, value: string, on = "2026-06-30") =>
  new ExchangeRate.ExchangeRate({
    from: AUD,
    to,
    rate: new Rate.Rate({ value: decimal(value) }),
    on: day(on),
    source: "RBA",
  });

/** What the source publishes, which a case sets. */
class Published extends Context.Service<
  Published,
  Ref.Ref<ReadonlyArray<ExchangeRate.ExchangeRate>>
>()("test/Published") {}

const source = Layer.effect(
  RateSource.RateSource,
  Effect.map(Published, (rates) =>
    RateSource.RateSource.of({
      published: (on) =>
        Effect.map(
          Ref.get(rates),
          Array.filter((each) => each.on === on),
        ),
    }),
  ),
).pipe(
  Layer.provideMerge(
    Layer.effect(Published, Ref.make<ReadonlyArray<ExchangeRate.ExchangeRate>>([])),
  ),
);

const publishes = (...rates: ReadonlyArray<ExchangeRate.ExchangeRate>) =>
  Published.use((ref) => Ref.set(ref, rates));

const modules = [Foundation.module, PartyDirectory.module, Catalogue.module, ExchangeRates.module];

const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  Catalogue.layer({ rounding: "half-from-zero", otherCurrencies: "convert" }).pipe(
    Layer.provide(
      Layer.merge(
        SupplierCosts.layer(new Rounding.RoundingPolicy({ mode: "half-even", scale: 6 })),
        Extension.layer([]),
      ),
    ),
    Layer.provideMerge(ExchangeRates.layer.pipe(Layer.provide(Authorization.layerPermissive))),
    Layer.provideMerge(
      Fixtures.servicesOver(
        Layer.merge(SqlOutbox.layer(), SqlCompanies.layer).pipe(
          Layer.provideMerge(Layer.effectDiscard(Effect.orDie(Migrator.run(modules)))),
          Layer.provideMerge(database),
        ),
      ),
    ),
    Layer.provideMerge(Layer.merge(database, source)),
  );

const enter = (
  from: Currency.CurrencyCode,
  to: Currency.CurrencyCode,
  value: string,
  on = "2026-06-30",
) =>
  RateEntries.RateEntries.use((entries) =>
    entries.enter({ from, to, rate: new Rate.Rate({ value: decimal(value) }), on: day(on) }),
  );

const importDay = (on: CalendarDate.CalendarDate) =>
  RateEntries.RateEntries.use((entries) => entries.import({ on }));

/** What core's port answers, or the rule it refuses with. */
const rateOn = (from: Currency.CurrencyCode, to: Currency.CurrencyCode, on: string) =>
  ExchangeRate.ExchangeRates.use((rates) => rates.rate({ from, to, on: day(on) })).pipe(
    Effect.match({
      onSuccess: ({ rate, on: of, source: by }) => `${BigDecimal.format(rate.value)} ${by} ${of}`,
      onFailure: (error) => ("code" in error ? error.code : error._tag),
    }),
  );

const recorded = Effect.map(takeEvents([RateEntryEvent.Entered]), Array.length);

/** Every rule of stored exchange rates, on one database. */
export const exchangeRatesSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`exchange rates, ${name}`, (it) => {
    it.effect("answers with the last entry of the latest day, in either direction", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* enter(AUD, USD, "0.6", "2026-06-01");
        yield* enter(AUD, USD, "0.7", "2026-06-20");
        const { items } = yield* RateEntries.RateEntries.use((entries) => entries.find({}));
        yield* enter(AUD, USD, "0.8", "2026-06-20");
        expect(yield* rateOn(AUD, USD, "2026-05-31")).toBe("core.no-exchange-rate");
        expect(yield* rateOn(AUD, USD, "2026-06-19")).toBe("0.6 manual 2026-06-01");
        expect(yield* rateOn(AUD, USD, "2026-07-31")).toBe("0.8 manual 2026-06-20");
        expect(yield* rateOn(USD, AUD, "2026-07-31")).toBe("1.25 manual 2026-06-20");
        yield* enter(USD, AUD, "1.3", "2026-06-20");
        expect(yield* rateOn(USD, AUD, "2026-07-31")).toBe("1.3 manual 2026-06-20");
        expect(yield* rateOn(AUD, USD, "2026-07-31")).toBe("0.8 manual 2026-06-20");
        expect(yield* rateOn(AUD, NZD, "2026-07-31")).toBe("core.no-exchange-rate");
        expect(yield* rateOn(AUD, USD, "2026-07-31").pipe(as("ana", otherTenant))).toBe(
          "core.no-exchange-rate",
        );
        // A correction is an entry of its own: those before it are as they were.
        const after = yield* RateEntries.RateEntries.use((entries) =>
          entries.find({ in: { id: Array.map(items, ({ id }) => id) } }),
        );
        expect(after.items).toEqual(items);
        expect(yield* recorded).toBe(4);
      }).pipe(as("ana")),
    );

    it.effect("imports a day once, then only what its source has changed", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const on = day("2026-06-30");
        const imported = Effect.map(
          importDay(on),
          ({ entered, unchanged }) => `${entered.length} new, ${unchanged} not`,
        );
        yield* publishes(
          published(USD, "0.65"),
          published(NZD, "1.09"),
          published(USD, "0.66", "2026-07-01"),
        );
        expect(yield* imported).toBe("2 new, 0 not");
        expect(yield* imported).toBe("0 new, 2 not");
        expect(yield* recorded).toBe(2);
        yield* enter(AUD, USD, "0.7");
        expect(yield* imported).toBe("0 new, 2 not");
        expect(yield* rateOn(AUD, USD, "2026-06-30")).toBe("0.7 manual 2026-06-30");
        yield* publishes(published(USD, "0.64"), published(NZD, "1.09"));
        expect(yield* imported).toBe("1 new, 1 not");
        expect(yield* rateOn(AUD, USD, "2026-06-30")).toBe("0.64 RBA 2026-06-30");
        expect((yield* importDay(day("2026-06-28"))).entered).toEqual([]);
      }).pipe(as("ana")),
    );

    it.effect("enters each rate once when a day is imported twice at once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* publishes(published(USD, "0.65"), published(NZD, "1.09"));
        const imports = yield* Effect.all(Array.replicate(importDay(day("2026-06-30")), 4), {
          concurrency: "unbounded",
        }).pipe(TestClock.withLive);
        expect(Array.flatMap(imports, ({ entered }) => entered)).toHaveLength(2);
        const { items } = yield* RateEntries.RateEntries.use((entries) => entries.find({}));
        expect(Array.map(items, ({ sequence }) => sequence)).toEqual([1, 1]);
      }).pipe(as("ana")),
    );

    it.effect("prices what a list has in another currency", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { variantId } = yield* Fixtures.newProduct("Mug");
        const list = yield* PriceLists.PriceLists.use((lists) =>
          lists.create({ name: "Standard", currency: AUD, isTaxInclusive: false }),
        );
        yield* PriceListItems.PriceListItems.use((items) =>
          items.create({
            priceListId: list.id,
            targetKind: "variant",
            targetId: variantId,
            unit: unit("EA"),
            breaks: [{ from: decimal("0"), pricing: { _tag: "Fixed", price: money("10") } }],
          }),
        );
        yield* enter(AUD, USD, "0.65");
        const quote = yield* Pricing.Pricing.use((pricing) =>
          pricing.quote({
            currency: USD,
            on: day("2026-07-02"),
            lines: [{ variantId, quantity: Fixtures.quantity("3"), selections: [] }],
          }),
        );
        expect(Fixtures.show(quote.total)).toBe("19.5 USD");
      }).pipe(as("ana")),
    );
  });
