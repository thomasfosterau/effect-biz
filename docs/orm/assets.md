# Assets, in your database

`@thomasfosterau/effect-biz-orm/assets/Assets` is a provider of [assets](../assets/README.md): it keeps the register, and the history of where each asset was, in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package.

## Example

`Assets.layer` provides the register, over the tables that `Assets.module` makes. `whereWasIt` is the module's own example, which knows nothing of either:

```ts
import { Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Address from "@thomasfosterau/effect-biz/Address";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
import * as AssetRegister from "@thomasfosterau/effect-biz/assets/Assets";
import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as Assets from "@thomasfosterau/effect-biz-orm/assets/Assets";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz-orm/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";

const day = CalendarDate.CalendarDate.make;

const site = (line: string): Asset.Place => ({
  kind: "address",
  address: new Address.Address({
    country: Country.CountryCode.make("AU"),
    lines: [line],
    locality: Option.some("Sydney"),
    subdivision: Option.some("NSW"),
    postcode: Option.some("2000"),
  }),
});

const whereWasIt = Effect.gen(function* () {
  const assets = yield* AssetRegister.Assets;
  const { id } = yield* assets.create({
    number: NumberSequence.DocumentNumber.make("A-1"),
    category: "tools",
    description: "Concrete saw",
    place: site("1 First St"),
    placedOn: day("2026-02-02"),
  });
  yield* assets.transfer(id, { place: Option.some(site("2 Second St")), on: day("2026-03-02") });

  const inFebruary = yield* assets.placementOn(id, day("2026-02-28"));
  return Option.match(
    Option.flatMap(inFebruary, ({ place }) => place),
    {
      onNone: () => "nobody knows",
      onSome: (place) => (place.kind === "address" ? place.address.lines.join() : "a warehouse"),
    },
  );
});

// This example has no warehouse and no employee: give it `Inventory.layer` and `Hr.layer` instead.
const others = Layer.mergeAll(
  Layer.mock(Departments.Departments, {}),
  Layer.mock(Employees.Employees, {}),
  Layer.mock(Locations.Locations, {}),
  Layer.mock(Warehouses.Warehouses, {}),
);

const layer = Assets.layer.pipe(
  Layer.provide(others),
  Layer.provideMerge(EventRecorder.layer),
  Layer.provideMerge(Layer.merge(SqlNumberSequences.layer, SqlOutbox.layer())),
  Layer.provideMerge(SqlCompanies.layer),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(
    Layer.mergeAll(
      Id.layer,
      Localisation.layerDefault,
      Authorization.layerPermissive, // allows everything: give your own policies instead
    ),
  ),
);

const company = Company.create({
  legalName: "Example Pty Ltd",
  tradingName: Option.none(),
  registrations: [],
  baseCurrency: Currency.make("AUD"),
  country: Country.CountryCode.make("AU"),
  locale: "en-AU",
  timeZone: "Australia/Sydney",
  fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
  rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 2 }),
});

Effect.runPromise(
  Migrator.run([Foundation.module, Assets.module]).pipe(
    Effect.andThen(company),
    Effect.flatMap(({ id }) => Tenancy.withCompany(whereWasIt, id)),
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // 1 First St
```

Run the migrations with those of the host's other modules, before anything uses the services ([Migrations](../sql/migrations.md)).

To number assets as they are created, define a `NumberSequence` for `Asset.documentType` in each company.

## Employees, departments and warehouses

It checks where an asset goes and who gets it in the services of [HR](hr.md) and [inventory](inventory.md), [as a system principal](reading-others.md): allow `assets.look-up` the actions that `Assets.lookUp` lists. Staff who move assets then need no permission to read employees or stock.

## From stock

`Assets.layer` makes no assets of stock. For that, provide `Acquisitions.layer` of `@thomasfosterau/effect-biz-orm/assets/Acquisitions` too, over inventory's services. It takes goods out of stock as another system principal: allow `assets.capitalise` what `Acquisitions.lookUp` lists.

## Files

`Assets.layer` keeps no files. To keep them, provide `Assets.layerFiles` too, over core's [`Attachments`](../core/records.md) and your own `BlobStore`.

## Commands at once

Commands that change what is part of what take turns within a company, so that of two that would close a circle the second is refused. One that is overtaken runs again by itself ([Retrying writes](../core/retrying-writes.md)).
