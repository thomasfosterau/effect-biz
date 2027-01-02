# Receivables, in your database

`@thomasfosterau/effect-biz-orm/receivables/Receivables` is a provider of [receivables](../receivables/README.md): it keeps them in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package.

## Example

`Receivables.layer` provides the services, over the tables that `Receivables.module` makes:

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
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Receivables from "@thomasfosterau/effect-biz/receivables/Receivables";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz-orm/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Storage from "@thomasfosterau/effect-biz-orm/receivables/Receivables";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";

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
  const { asAt, bands, rows } = yield* Receivables.Receivables.use((receivables) =>
    receivables.ageing({ asAt: CalendarDate.CalendarDate.make("2026-07-31") }),
  ).pipe(Tenancy.withCompany(companyId));
  return `${asAt}, by ${bands.join(", ")} days: ${rows.length} customers`;
});

const layer = Storage.layer.pipe(
  Layer.provide(PartyDirectory.layer), // who owes it
  Layer.provide(Extension.layerEmpty),
  Layer.provide([
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  // What payments need: a number for each, and the day's exchange rates.
  Layer.provide([SqlNumberSequences.layer, ExchangeRate.layer([])]),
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
).then(console.log); // 2026-07-31, by 30, 60, 90 days: 0 customers
```

Run the migrations with those of the host's other modules, before anything uses the services ([Migrations](../sql/migrations.md)). It reads parties through their service, [as a system principal](reading-others.md): allow `receivables.look-up` `party:read`, which `Receivables.lookUp` lists.

## Subscribers

Nothing is owed until the host's `Dispatcher` has these:

- `InvoicingLink.followInvoices` makes receivables of issued [invoices](invoicing.md) and credit notes, and cancels them when one is voided. It reads them as the system principal `receivables.follow-invoices`, which needs `invoice:read`, `credit-note:read` and `invoice:record-paid` (`InvoicingLink.lookUp`). What was issued before the host had this subscriber has no receivable.
- `InvoicingLink.tellInvoices` has an invoice say the day it was paid, once what it asked for is settled, and that it no longer is when a payment is taken back.
- `ReceivablesSubscriber.repointMerged` names the survivor on the receivables and payments of customers that were merged.

```ts
import * as InvoicingLink from "@thomasfosterau/effect-biz-orm/receivables/InvoicingLink";
import * as ReceivablesSubscriber from "@thomasfosterau/effect-biz-orm/receivables/ReceivablesSubscriber";

// Beside your other subscribers, in the host's `Dispatcher`.
export const subscribers = [
  InvoicingLink.followInvoices,
  InvoicingLink.tellInvoices,
  ReceivablesSubscriber.repointMerged,
];

console.log(subscribers.length); // 3
```

## Credit limits

`SalesLink.layerCreditExposure` fills sales' `CreditExposure` port: what a customer owes in the company's base currency, less the credit they have not used. Give it to the [sales](../sales/README.md#what-the-host-gives) services in place of `CreditExposure.layerNone`.

```ts
import { Layer } from "effect";
import * as SalesLink from "@thomasfosterau/effect-biz-orm/receivables/SalesLink";

console.log(Layer.isLayer(SalesLink.layerCreditExposure)); // true
```

It asks for the company, so whoever confirms an order needs no permission to read receivables. An invoice counts once `InvoicingLink.followInvoices` has heard of it.

## How it is kept

- **One row for each receivable**, in `effect_biz_receivables`. A unique index allows one for each instalment of a document.
- **One row for each allocation**, in `effect_biz_receivable_allocations`, written in one transaction with what is left of both its receivables. Two that are made at once never settle a receivable twice: the second is worked out on what the first left, and refused if that is not enough.
- **One row for each payment and refund**, in `effect_biz_customer_payments`, written in one transaction with its receivable and what it is set against. Unique indexes allow a company one of each number and of each external key.
- **What each has changed of what is owed**, by day, in `effect_biz_receivable_entries`, in whole minor units. Rows are only ever added, in that same transaction, and an ageing adds them up.
- **Ids** are UUIDs. Any other is `NotFound`.
