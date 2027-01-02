# Payables, in your database

`@thomasfosterau/effect-biz-orm/payables/Payables` is a provider of [payables and payees' accounts](../payables/README.md): it keeps them in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package.

## Example

`Payables.layer` provides the services, over the tables that `Payables.module` makes:

```ts
import { Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Payables from "@thomasfosterau/effect-biz/payables/Payables";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as PartySql from "@thomasfosterau/effect-biz/party/Sql";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz/sql/SqlCompanies";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Storage from "@thomasfosterau/effect-biz-orm/payables/Payables";

const program = Effect.gen(function* () {
  yield* Migrator.run([Foundation.module, Storage.module]);
  const { id: companyId } = yield* Company.create({
    legalName: "Example Pty Ltd",
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: Currency.make("AUD"),
    country: Country.CountryCode.make("AU"),
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: new Rounding.RoundingPolicy({ mode: "half-from-zero", scale: 2 }),
  });
  const { asAt, bands, rows } = yield* Payables.Payables.use((payables) =>
    payables.ageing({ asAt: CalendarDate.CalendarDate.make("2026-07-31") }),
  ).pipe(Tenancy.withCompany(companyId));
  return `${asAt}, by ${bands.join(", ")} days: ${rows.length} payees`;
});

const layer = Storage.layer.pipe(
  Layer.provide(Parties.layer.pipe(Layer.provide(PartySql.layer))), // whose accounts they are
  Layer.provide([
    Extension.layerEmpty,
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(SqlCompanies.layer),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(Localisation.layerDefault),
  Layer.provideMerge(Id.layer),
);

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // 2026-07-31, by 30, 60, 90 days: 0 payees
```

Run the migrations with those of the host's other modules, before anything uses the service ([Migrations](../sql/migrations.md)).

## Subscribers

Nothing is owed until the host's `Dispatcher` has these:

- `BillsLink.followBills` makes payables of approved [bills](bills.md), and cancels them when a bill is voided. It reads the bills that `effect-biz-orm/bills/Bills` keeps in the same database. A bill that was approved before the host had this subscriber has no payable.
- `PayablesSubscriber.repointMerged` names the survivor on the payables and the accounts of payees that were merged.

```ts
import * as BillsLink from "@thomasfosterau/effect-biz-orm/payables/BillsLink";
import * as PayablesSubscriber from "@thomasfosterau/effect-biz-orm/payables/PayablesSubscriber";

// Beside your other subscribers, in the host's `Dispatcher`.
export const subscribers = [BillsLink.followBills, PayablesSubscriber.repointMerged];

console.log(subscribers.length); // 2
```

## How it is kept

- **One row for each payable**, in `effect_biz_payables`. A unique index allows one for each instalment of a document.
- **What each has changed of what is owed**, by day, in `effect_biz_payable_entries`, in whole minor units. Rows are only ever added, in the transaction that changes the payable, and an ageing adds them up: no balance is stored.
- **Payees' accounts** are in `effect_biz_payee_accounts`, and their names and numbers apart from them in `effect_biz_payee_account_details`, which only `reveal` and what pays them read. They are kept as they are: the package encrypts nothing, so use a database that is encrypted at rest, and let few people read that table.
- **Ids** are UUIDs. Any other is `NotFound`.
