# Ledger

The general ledger: each company's chart of accounts, its journals, and what they come to.

People write journals as drafts and post them, and the modules that sell, buy and keep stock record theirs. Either way the debits are equal to the credits, and what is posted never changes.

This is the ledger as an idea. An application is written against its services, and a [provider](../core/providers.md) keeps the books: each company may have its own.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

> [!NOTE]
> Closing a period or a year, tax, invoices, bills and the financial statements are not built yet, and no other module of effect-biz posts here yet.

## Example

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
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
import * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as Ledger from "@thomasfosterau/effect-biz/ledger/orm/Ledger";

const AUD = Currency.make("AUD");
const aud = (amount: string) => Money.make(Decimal.make(amount), AUD);
const today = CalendarDate.CalendarDate.make("2026-07-01");

const keep = Effect.gen(function* () {
  const accounts = yield* Accounts.Accounts;
  const journals = yield* Journals.Journals;
  const balances = yield* Balances.Balances;

  const bank = yield* accounts.create({ code: "1000", name: "Bank", kind: "asset" });
  const rent = yield* accounts.create({ code: "6000", name: "Rent", kind: "expense" });

  const draft = yield* journals.create({
    date: today,
    description: "July's rent",
    lines: [
      { accountId: rent.id, side: "debit", amount: aud("2200") },
      { accountId: bank.id, side: "credit", amount: aud("2200") },
    ],
  });
  const { number } = yield* journals.post(draft.id);

  const { rows } = yield* balances.trialBalance({ asAt: today });
  const lines = rows.map(
    ({ name, debit, credit }) =>
      `${name} ${BigDecimal.format(debit.amount)}/${BigDecimal.format(credit.amount)}`,
  );
  return `${Option.getOrThrow(number)}: ${lines.join(", ")}`;
});

const program = Effect.gen(function* () {
  const { id: companyId } = yield* Company.create({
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
  // A company numbers its journals, once: when it is set up.
  yield* NumberSequence.define({
    companyId,
    documentType: Journal.documentType,
    pattern: NumberSequence.Pattern.make("J-{#}"),
  });
  return yield* Tenancy.withCompany(keep, companyId);
});

// The provider, here one that keeps the ledger in memory.
const layer = Ledger.layer.pipe(
  Layer.provide([
    ExchangeRate.layer([]), // the rates of amounts in another currency
    EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(
    Layer.mergeAll(
      Ledger.layerMemory,
      NumberSequence.layerMemory.pipe(Layer.provideMerge(Company.layerMemory)),
    ),
  ),
  Layer.provideMerge(UnitOfWork.layerMemory),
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
).then(console.log); // J-0001: Bank 0/2200, Rent 2200/0
```

## The chart of accounts (`./ledger/Accounts`)

An account has a code that is its own within the company, whatever its case, and a `kind`: asset, liability, equity, income or expense.

- **A group** (`isGroup`) holds other accounts of its kind, to any depth, and takes no postings.
- **A control account** (`isControl`) is one that a module keeps, such as what customers owe. Only `JournalRecorder` posts to it, so that it always agrees with that module.
- **For good.** Its kind, and whether it is a group, are fixed when it is made. Everything else can change.
- **Groups** are `Unsupported` where the provider has none.
- **Archiving** needs an account that comes to nothing, or a group with nothing active in it. What was posted stays in the reports.

effect-biz ships no chart: make the accounts your company needs when you set it up.

## Journals (`./ledger/Journals`)

A draft may be unfinished. `post` checks it and puts it in the ledger, with a number if the provider gives them. It is refused with a `BusinessRuleViolation` when:

| Code | When |
| --- | --- |
| `ledger.no-lines`, `ledger.no-amount` | There is nothing in it. |
| `ledger.unbalanced` | The debits are not equal to the credits. |
| `ledger.unknown-account`, `ledger.account-archived`, `ledger.account-is-group` | An account takes no postings. |
| `ledger.control-account` | A person posts to an account that a module keeps. |
| `ledger.other-currency` | The company's base currency changed since it was drafted. |

A posted journal is never changed or cancelled. `reverse` posts its opposite, once, on the same day or later. To take a reversal back, write the journal again.

**Other currencies.** The ledger is in the company's base currency. A line in another is converted at the `rate` it names, or that of the host's `ExchangeRates` for the journal's day, and keeps the amount and the rate as its `original`. Give `base` to say what a line comes to instead, for the cent that rounding leaves over.

## Recording from a module (`./ledger/JournalRecorder`)

A module posts what happened with `record`, from a subscriber to its own event:

```ts
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Money from "@thomasfosterau/effect-biz/Money";
import type * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import * as JournalRecorder from "@thomasfosterau/effect-biz/ledger/JournalRecorder";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";

interface Sold {
  readonly id: string;
  readonly on: CalendarDate.CalendarDate;
  readonly total: Money.Money;
}

export const recordSale = (
  { id, on, total }: Sold,
  accounts: { readonly receivable: Account.AccountId; readonly sales: Account.AccountId },
) =>
  JournalRecorder.JournalRecorder.use((recorder) =>
    recorder.record({
      key: `sale/${id}`,
      source: { entityKind: "Sale", entityId: id },
      date: on,
      description: "Sale",
      lines: [
        { accountId: accounts.receivable, side: "debit", amount: total },
        { accountId: accounts.sales, side: "credit", amount: total },
      ],
    }),
  );

console.log(Journals.actions.action("record")); // "journal:record"
```

- **Once.** The `key` names what is recorded. Recording it again gives the journal there is, so an event that is delivered twice posts once.
- **Afterwards, not together.** The journal is not stored with your document: it follows it. Until it has, the document is real and the ledger does not have it yet.
- **Taken back by the module.** `retract` posts the opposite, under a key of its own. `reverse` refuses such a journal (`ledger.recorded-by-module`). When events arrive out of order there may be nothing to take back yet: that is `NotFound`, and the event is delivered again.
- **Who may.** Whoever the subscriber runs as needs `journal:record`. It is not served over HTTP or RPC.

## Balances (`./ledger/Balances`)

Both are of the current company, and are added up from what was posted.

- **`trialBalance`** gives what each account came to at the end of a day, on the side it has more on, and the two totals, which are equal. Accounts that come to nothing are left out.
- **`activity`** gives what was posted to one account over some days, a page at a time, with its balance before and after. A balance is less than zero when there is more on the credit side.

## Writing a provider

Write each service's `Implementation` and pass it to the service's `make` ([Providers](../core/providers.md)). `./ledger/Rules` has the rules above as functions, if you keep the ledger yourself. Then run the contract over your layers:

```ts
import * as Auth from "@thomasfosterau/effect-auth";
import * as Testing from "@thomasfosterau/effect-biz/ledger/Testing";

const cases = Testing.contract({
  // Somebody whom your policies allow nothing.
  denied: Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", "nobody")),
});

// Run each for a new company, as somebody who may do everything.
console.log(cases.every(({ name }) => name.length > 0)); // true
```

## A provider that stores it (`./ledger/orm`)

`Ledger.layer` provides every service over two repositories. `Ledger.layerMemory` keeps them in memory, and `Sql.layer` in Postgres, SQLite or Cloudflare D1. It numbers journals by the company's `NumberSequence` for `Journal.documentType`, one in each unit of work, and its revisions are the versions of rows. Create the tables with the SQL module's [migrator](../sql/migrations.md):

```ts
import { Effect, Layer } from "effect";
import * as LedgerSql from "@thomasfosterau/effect-biz/ledger/orm/Sql";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";

const stores = LedgerSql.layer.pipe(
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
);

const migrate = Migrator.run([Foundation.module, LedgerSql.module]);

Effect.runPromise(migrate.pipe(Effect.provide(stores))).then((applied) =>
  console.log(applied.length > 0),
); // true
```

| Table (with the prefix `effect_biz_`) | Holds |
| --- | --- |
| `ledger_accounts` | One row for each account. |
| `ledger_journals` | One row for each journal, with its lines as JSON. |
| `ledger_postings` | One row for each account in a posted journal, in minor units. Balances are added up from these. |

Indexes make a code, a number and a key each one thing's alone within a company, and a journal taken back only once.

## Web APIs (`./ledger/HttpApi` and `./ledger/Rpc`)

The services are served over [JSON:API and RPC](../core/api.md): `LedgerGroup` with `ledgerHandlers`, and `LedgerRpcs` with `layer`, whose names begin with `ledger.`. `./ledger/HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer.

```ts
import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
import * as LedgerHttpApi from "@thomasfosterau/effect-biz/ledger/HttpApi";

// The host's API, with the ledger among its groups.
const HostApi = HttpApi.make("host").add(LedgerHttpApi.LedgerGroup);

export const LedgerLive = HttpApiBuilder.group(HostApi, "ledger", (handlers) =>
  handlers.handleAll(LedgerHttpApi.ledgerHandlers),
);

console.log("/journals/{id}/post" in OpenApi.fromApi(HostApi).paths); // true
```

[The CRM's guide](../crm/storage-and-apis.md#web-apis-httpapi-and-rpc) has a complete host, with its caller and its services.

- **For one company.** Every request is for the caller's company.
- **Commands** are `POST /journals/{id}/post`, `POST /ledger-accounts/{id}/archive` and so on, with their input in `meta`. Those that change something need the `meta.revision` that it was read at, or `null` where there is none ([Revisions](../core/providers.md#revisions-revision)).
- **Reports** are `POST /ledger-accounts/trial-balance` and `POST /ledger-accounts/{id}/activity`.
- **Finding journals** takes `accountId`, `sourceId` and `reversesId` beside `filter`. RPC's `holding` takes several of each.
- **Retries.** Whatever makes something new takes an `Idempotency-Key`, so provide `JsonApi.layerIdempotency` with a store that lasts.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./ledger/Accounts`, `./ledger/Journals`, `./ledger/JournalRecorder`, `./ledger/Balances` | The services, each with its `make` for a provider. All but the recorder have an action catalogue (`actions`); it uses that of `Journals`. |
| `./ledger/Account`, `./ledger/Journal`, `./ledger/Balance` | The entities, the commands' inputs, the queries and the reports. |
| `./ledger/AccountEvent`, `./ledger/JournalEvent` | The events, and their `auditTrail` lists for `AuditTrail.subscriber`. |
| `./ledger/Rules` | What is true of every ledger, for a provider that keeps one itself. |
| `./ledger/Testing` | The `contract` that every provider passes. |
| `./ledger/HttpApi`, `./ledger/Rpc` | The services over JSON:API and RPC. |
| `./ledger/orm/Ledger`, `./ledger/orm/Sql` | The provider that stores the ledger, and its database. |
| `./ledger/orm/AccountRepository`, `./ledger/orm/JournalRepository` | That provider's persistence ports. |
