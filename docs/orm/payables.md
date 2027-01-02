# Payables, in your database

`@thomasfosterau/effect-biz-orm/payables/Payables` is a provider of [payables, payees' accounts and payment batches](../payables/README.md): it keeps them in Postgres, SQLite or Cloudflare D1.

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
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as BankFiles from "@thomasfosterau/effect-biz/payables/BankFiles";
import * as Payables from "@thomasfosterau/effect-biz/payables/Payables";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz-orm/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as OrgChart from "@thomasfosterau/effect-biz/workflow/OrgChart";
import * as Workflow from "@thomasfosterau/effect-biz-orm/workflow/Workflow";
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
  Layer.provide(PartyDirectory.layer), // whose accounts they are
  Layer.provide([
    Workflow.layer, // who agrees to a payment batch
    BankFiles.layerNone, // the layout that your bank takes instead
    ExchangeRate.layer([]), // what payments in other currencies cost
  ]),
  Layer.provide([
    OrgChart.layerEmpty,
    Extension.layerEmpty,
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(SqlNumberSequences.layer.pipe(Layer.provideMerge(SqlCompanies.layer))),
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

Run the migrations with those of the host's other modules, before anything uses the service ([Migrations](../sql/migrations.md)). It reads parties through their service, [as a system principal](reading-others.md): allow `payables.look-up` `party:read`, which `Payables.lookUp` lists.

## Subscribers

The host's `Dispatcher` needs these. Nothing is owed without `followBills`, and no payment batch is approved without `applyDecisions`:

- `BillsLink.followBills` makes payables of approved [bills](bills.md), holds them while a bill is disputed, and cancels them when it is voided. It reads the bills as the system principal `payables.follow-bills`, which needs `bill:read` (`BillsLink.lookUp`). A bill that was approved before the host had this subscriber has no payable.
- `PurchasingLink.recordPayments` tells [purchase orders](../purchasing/receiving.md#what-was-paid) how much of their bills was paid. It reads the bills as the system principal `payables.record-order-payments`, which needs `bill:read` (`PurchasingLink.lookUp`), and changes the orders that this package keeps in the same database.
- `PayablesSubscriber.applyDecisions` takes the decision on a payment batch to it, where a policy asks somebody.
- `PayablesSubscriber.repointMerged` names the survivor on the payables and the accounts of payees that were merged.

```ts
import * as BillsLink from "@thomasfosterau/effect-biz-orm/payables/BillsLink";
import * as PayablesSubscriber from "@thomasfosterau/effect-biz-orm/payables/PayablesSubscriber";
import * as PurchasingLink from "@thomasfosterau/effect-biz-orm/payables/PurchasingLink";

// Beside your other subscribers, in the host's `Dispatcher`.
export const subscribers = [
  BillsLink.followBills,
  PurchasingLink.recordPayments,
  PayablesSubscriber.applyDecisions,
  PayablesSubscriber.repointMerged,
];

console.log(subscribers.length); // 4
```

## How it is kept

- **One row for each payable**, in `effect_biz_payables`. A unique index allows one for each instalment of a document.
- **What each has changed of what is owed**, by day, in `effect_biz_payable_entries`, in whole minor units. Rows are only ever added, in the transaction that changes the payable, and an ageing adds them up: no balance is stored.
- **Payees' accounts** are in `effect_biz_payee_accounts`, and their names and numbers apart from them in `effect_biz_payee_account_details`, which only `reveal` and what pays them read. They are kept as they are: the package encrypts nothing, so use a database that is encrypted at rest, and let few people read that table.
- **Payment batches** are in `effect_biz_payment_batches`, each with its payments. A payable's row names the batch that is to pay it, and both are written in one transaction.
- **Batches are numbered** by the company's `NumberSequence` for `PaymentBatch.documentType`, which it needs before the first.
- **Ids** are UUIDs. Any other is `NotFound`.
