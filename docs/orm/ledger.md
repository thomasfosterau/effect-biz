# The ledger, in your database

`@thomasfosterau/effect-biz-orm/ledger/Ledger` is a provider of the [ledger](../ledger/README.md): it stores each company's accounts and journals, and what it has closed, in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package that the ledger needs.

## Example

`Ledger.layer` provides every service of the ledger, over the tables that `Ledger.module` makes. `payRent` is the ledger guide's own example, which knows nothing of either:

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
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
import * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz-orm/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as Ledger from "@thomasfosterau/effect-biz-orm/ledger/Ledger";

const AUD = Currency.make("AUD");
const aud = (amount: string) => Money.make(Decimal.make(amount), AUD);
const today = CalendarDate.CalendarDate.make("2026-07-01");

const payRent = Effect.gen(function* () {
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
  yield* Migrator.run([Foundation.module, Ledger.module]);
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
  return yield* Tenancy.withCompany(payRent, companyId);
});

const layer = Ledger.layer.pipe(
  Layer.provide([
    ExchangeRate.layer([]), // the rates of amounts in another currency
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    WaitingPostings.layerNone, // no module posts here: name the subscribers that do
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
).then(console.log); // J-0001: Bank 0/2200, Rent 2200/0
```

Run the migrations with those of the host's other modules, before anything uses the ledger ([Migrations](../sql/migrations.md)).

## The account mapping

`@thomasfosterau/effect-biz-orm/ledger/AccountMappings` stores [which accounts modules post to](../ledger/README.md#which-accounts-modules-post-to-ledgeraccountmappings). It has a `module` and a `layer` of its own, as it is also for companies whose ledger is elsewhere: give it the `Accounts` of whichever they have.

```ts
import { Layer } from "effect";
import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
import * as AccountMappings from "@thomasfosterau/effect-biz-orm/ledger/AccountMappings";
import * as Ledger from "@thomasfosterau/effect-biz-orm/ledger/Ledger";

export const ledger = AccountMappings.layer.pipe(
  Layer.provideMerge(Ledger.layer),
  Layer.provide(PostingNeeds.layer([])), // what your modules post for
);

console.log([Ledger.module.name, AccountMappings.module.name].join()); // ledger,ledger-mappings
```

## How it is kept

- **Numbers** come from the company's `NumberSequence` for `Journal.documentType`. One journal is numbered in each unit of work.
- **Revisions** are the versions of rows.
- **Ids** are UUIDs. Any other is `NotFound`.
- **Balances and financial statements** are never stored. Each is added up from what was posted, and a statement with all its columns in one query.
- **Posting and closing at once** cannot miss each other: a journal commits only if what is closed is as it was read, and a year closes only if nothing was posted to it meanwhile. Whichever loses is tried again.
- **Closing a year** posts its journal and closes it in one commit. The journal's source is a `FiscalYear`, by its last day.
- **Events** go to the outbox in the same commit as what they tell of.

| Table (with the prefix `effect_biz_`) | Holds |
| --- | --- |
| `ledger_accounts` | One row for each account. |
| `ledger_journals` | One row for each journal, with its lines as JSON. |
| `ledger_postings` | One row for each account in a posted journal, in minor units. Balances are added up from these. |
| `ledger_books` | One row for each company, from its first posting on, with what it has closed and chosen. |
| `ledger_account_mappings` | One row for each company that maps accounts, with its rules as JSON. |

Indexes make a code, a number and a key each one thing's alone within a company, and a journal taken back only once.
