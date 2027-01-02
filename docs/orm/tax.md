# Tax, in your database

`@thomasfosterau/effect-biz-orm/tax/Tax` is a provider of [tax](../tax/README.md): it keeps `TaxCodes` and `TaxSettings` in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package.

## Example

`Tax.layer` provides both, over the tables that `Tax.module` makes. `Taxes.layer` works out tax from them, with the company's own rounding:

```ts
import { BigDecimal, Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
import * as Taxes from "@thomasfosterau/effect-biz/tax/Taxes";
import * as TaxSettings from "@thomasfosterau/effect-biz/tax/TaxSettings";
import * as Tax from "@thomasfosterau/effect-biz-orm/tax/Tax";

const AUD = Currency.make("AUD");

const taxInPrice = Effect.gen(function* () {
  const { id: taxCodeId } = yield* TaxCodes.TaxCodes.use((codes) =>
    codes.create({
      code: "GST",
      name: "GST on sales",
      use: "sales",
      kind: "taxable",
      rates: [
        {
          from: CalendarDate.CalendarDate.make("2000-07-01"),
          percentage: new Percentage.Percentage({ value: Decimal.make("10") }),
        },
      ],
    }),
  );
  // Every sale gets that code, unless another rule is closer.
  yield* TaxSettings.TaxSettings.use((settings) =>
    settings.configure({ rules: [{ use: "sales", taxCodeId }] }),
  );
  const taxes = yield* Taxes.Taxes;
  const { tax } = yield* taxes.calculate({
    use: "sales",
    on: CalendarDate.CalendarDate.make("2026-06-30"),
    currency: AUD,
    isTaxInclusive: true,
    lines: [{ id: "1", amount: Money.make(Decimal.make("110"), AUD) }],
  });
  return BigDecimal.format(tax.amount);
});

const layer = Taxes.layer.pipe(
  Layer.provideMerge(Tax.layer),
  Layer.provide([
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(SqlCompanies.layer),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(Layer.merge(Id.layer, Localisation.layerDefault)),
);

const company = Company.create({
  legalName: "Example Pty Ltd",
  tradingName: Option.none(),
  registrations: [],
  baseCurrency: AUD,
  country: Country.CountryCode.make("AU"),
  locale: "en-AU",
  timeZone: "Australia/Sydney",
  fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
  rounding: new Rounding.RoundingPolicy({ mode: "half-from-zero", scale: 2 }),
});

Effect.runPromise(
  Migrator.run([Foundation.module, Tax.module]).pipe(
    Effect.andThen(company),
    Effect.flatMap(({ id }) => taxInPrice.pipe(Tenancy.withCompany(id))),
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // 10
```

Run the migrations with those of the host's other modules, before anything uses the services ([Migrations](../sql/migrations.md)).

## How it is kept

- **One row for each code**, in `effect_biz_tax_codes`, with its rates as JSON.
- **A code** is one company's alone, whatever its case and even once it is archived: a unique index holds it.
- **One row for each company's settings**, in `effect_biz_tax_settings`, with the rules as JSON. A unique index keeps it to one.
- **The tax on a document** is worked out when it is asked for, and never stored.
- **Ids** are UUIDs. Any other is `NotFound`.
