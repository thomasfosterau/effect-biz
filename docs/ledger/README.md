# Ledger

The general ledger: each company's chart of accounts, its journals, and what they come to.

People write journals as drafts and post them, and the modules that sell, buy and keep stock record theirs. Either way the debits are equal to the credits, and what is posted never changes. Periods and years close, and take no more postings.

This is the ledger as an idea. An application is written against its services, and a [provider](../core/providers.md) keeps the books: each company may have its own.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

> [!NOTE]
> The cash flow statement is not built yet. Of effect-biz's other modules, [inventory](../inventory/ledger.md), [invoices](../invoicing/ledger.md) [supplier bills](../bills/ledger.md) and [their payments](../payables/ledger.md) post here.

## Example

```ts
import { BigDecimal, Effect, Option } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";

const AUD = Currency.make("AUD");
const aud = (amount: string) => Money.make(Decimal.make(amount), AUD);
const today = CalendarDate.CalendarDate.make("2026-07-01");

export const payRent = Effect.gen(function* () {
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
  return `${Option.getOrElse(number, () => "Not numbered")}: ${lines.join(", ")}`;
});

console.log(Effect.isEffect(payRent)); // true
```

It says nothing of who keeps the ledger. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores it in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/ledger.md) runs this same program.
- **Somewhere else.** Write a provider of your own: see [Writing a provider](#writing-a-provider).
- **Both.** [Each company chooses](#a-provider-for-each-company-ledgerproviders).

## A provider for each company (`./ledger/Providers`)

`Providers.layer` provides the same services over several providers, and passes each call to the current company's:

```ts
import { Effect, type Layer } from "effect";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Providers from "@thomasfosterau/effect-biz/ledger/Providers";

// Your own setting, wherever you keep it.
const chosen = new Map([
  ["0190a6e4-1c2d-7abc-8def-0000000000c1", "database" as const],
  ["0190a6e4-1c2d-7abc-8def-0000000000c2", "xero" as const],
]);

export const eachToItsOwn = <E1, R1, E2, R2>(
  database: Layer.Layer<Providers.Services, E1, R1>, // such as effect-biz-orm's `Ledger.layer`
  xero: Layer.Layer<Providers.Services, E2, R2>, // such as one that you wrote
) =>
  Providers.layer({
    providers: { database, xero },
    choose: Effect.flatMap(Tenancy.currentCompany, (companyId) =>
      Effect.fromNullishOr(chosen.get(companyId)).pipe(
        Effect.mapError(() => new BizError.Unavailable({ service: "Ledger" })),
      ),
    ),
  });

console.log(chosen.size); // 2
```

- **The setting is yours.** effect-biz stores no choice. `choose` runs at every call, for the current tenant and company, so make it cheap.
- **A company that has not chosen** has no ledger: fail with `Unavailable`. What a module posts for it [waits](#when-a-posting-does-not-arrive).
- **Changing it moves nothing.** The accounts, the journals and the keys of what was recorded stay where they are. Once something is posted, a change is a migration: stop posting, let what waits arrive, move the books, and only then change the setting. A posting that is tried again at another provider is posted there too.

## The chart of accounts (`./ledger/Accounts`)

An account has a code that is its own within the company, whatever its case, and a `kind`: asset, liability, equity, income or expense.

- **A group** (`isGroup`) holds other accounts of its kind, to any depth, and takes no postings.
- **A control account** (`isControl`) is one that a module keeps, such as what customers owe. Only `JournalRecorder` posts to it, so that it always agrees with that module.
- **Cash flow** (`cashFlow`) is where a [cash flow statement](#the-cash-flow-statement) counts it: `cash`, `operating`, `investing` or `financing`. Mark at least your bank accounts as `cash`. Only an asset or a liability can be, and a group has no mark of its own. A provider that keeps none refuses it as `Unsupported`.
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
| `ledger.period-closed`, `ledger.period-locked` | Its day is in a [period that is closed](#periods-and-years-ledgerperiods). |

A posted journal is never changed or cancelled. `reverse` posts its opposite, once, on the same day or later. To take a reversal back, write the journal again.

**Other currencies.** The ledger is in the company's base currency. A line in another is converted at the `rate` it names, or that of the host's `ExchangeRates` for the journal's day, and keeps the amount and the rate as its `original`. Give `base` to say what a line comes to instead, for the cent that rounding leaves over.

**Dimensions.** A line may say what else it is told apart by, such as its cost centre: `dimensions: { "cost-centre": valueId }`, a [`DimensionSet`](../../packages/core/src/DimensionSet.ts). The ledger keeps what it is given and does not check that there is such a dimension or value. Taking a journal back takes its dimensions back too, and [`byDimension`](#balances-ledgerbalances) adds them up. A provider that has no dimensions refuses them as `Unsupported`.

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
- **Late.** When the journal's day is closed, it goes to the first open day, at the exchange rate of its own day. A company that chose to `refuse` such postings gets a [refusal](#when-a-posting-does-not-arrive) instead.
- **Keys that begin with `ledger/`** are the ledger's own.
- **Taken back by the module.** `retract` posts the opposite, under a key of its own. `reverse` refuses such a journal (`ledger.recorded-by-module`). When events arrive out of order there may be nothing to take back yet: that is `NotFound`, and the event is delivered again.
- **Who may.** Whoever the subscriber runs as needs `journal:record`. It is not served over HTTP or RPC.

### When a posting does not arrive

A provider may be down, or refuse a posting: an account is archived, say, or its period is closed. The event then stays in the [outbox](../core/events.md#what-was-not-handled), and nothing is lost or posted twice.

- **An outage** is tried again. Five attempts take about 15 seconds, so give a dispatcher that posts to a system over a network a higher `maxAttempts`.
- **A refusal** fails each time, and the event is dead-lettered with the error's tag and message.
- **To see what waits**, or was refused, ask `Outbox.undelivered` about the subscribers that post, and keep those whose `envelope.companyId` is the company's.
- **To post it after all**, put right what was wrong and give it to `Outbox.redeliver`. If the provider had it already, the key gives the journal there is.

## Which accounts modules post to (`./ledger/AccountMappings`)

A module knows what it posts for, and a company which of its accounts that is. `AccountMappings` keeps the rules between the two: a `purpose` that the module names, such as `inventory.stock`, and the account for it.

```ts
import { Effect } from "effect";
import type * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import * as AccountMapping from "@thomasfosterau/effect-biz/ledger/AccountMapping";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";

const purpose = AccountMapping.Purpose.make("inventory.stock");

export const mapStock = (stock: Account.AccountId, cellar: Account.AccountId) =>
  Effect.gen(function* () {
    const mappings = yield* AccountMappings.AccountMappings;
    yield* mappings.set({
      rules: [
        { purpose, accountId: stock },
        { purpose, when: { productCategory: "wine" }, accountId: cellar },
      ],
    });
    // What the module asks at each posting: the cellar, with the rule that says so.
    return yield* mappings.resolve({ purpose, facts: { productCategory: "wine" } });
  });

console.log(AccountMappings.actions.action("change")); // "account-mapping:change"
```

- **Conditions** are on what a module knows of what it posts, and all of them have to hold. A rule with none is for the rest.
- **The closest rule wins.** The conditions count in this order: `taxCode`, `payItem`, `expenseCategory`, `productCategory`, `partyCategory`, `department`, `warehouse`, `paymentMethod`, `documentType`. Of two rules that match, the one with a condition on the first of these that the other has none on is taken. `resolve` gives that rule and those it `passedOver`.
- **Nothing is guessed.** Without a rule, `resolve` fails with `ledger.account-mapping-missing`, which names the purpose and the facts. The module's event is dead-lettered with it: set the rule, and [post it after all](#when-a-posting-does-not-arrive).
- **Before you go live,** `readiness` says what is missing or wrong for each purpose of a module, or of all: each needs a rule with no conditions, and an account that takes postings and is of the right kind. A purpose that is optional may have no rules.
- **A rule changes what is posted from then on.** What is posted already stays where it is, so move the balance with a journal. On a control account that is the module's to do, as people do not post there: map a new account before the first posting, or once the old one is at zero.
- **It is effect-biz's own**, whoever keeps the ledger: a company whose books are elsewhere maps to its accounts there.

The host lists what its modules post for with `PostingNeeds.layer`. Each module that posts has its list.

## Periods and years (`./ledger/Periods`)

A company's fiscal year begins on its `fiscalYearStart`, and its periods are the months of that year. They close in order, so what is closed is every day up to one:

| Status   | Who posts to it, or reverses a journal on a day of it |
| -------- | ----------------------------------------------------- |
| `open`   | Everybody who may post.                               |
| `closed` | Whoever may `ledger-period:post-closed` as well.      |
| `locked` | Nobody.                                               |

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";

const day = CalendarDate.CalendarDate.make;

export const closeTheYear = (retainedEarningsId: Account.AccountId) =>
  Effect.gen(function* () {
    const periods = yield* Periods.Periods;
    // Once: where the profit or loss of each year goes.
    yield* periods.configure({ retainedEarningsId });
    yield* periods.close({ to: day("2026-05-31") }); // every month up to May
    return yield* periods.closeYear({ endsOn: day("2026-06-30") });
  });

console.log(Periods.actions.action("close-year")); // "ledger-period:close-year"
```

- **`close` and `lock`** take every period up to a day that one ends on. **`reopen` and `unlock`** take every period from a day that one starts on. A locked period is unlocked before it is reopened.
- **`closeYear`** posts a journal on the year's last day that takes what is in every income and expense account to retained earnings, so that the next year starts at zero, and locks the year. Years close one after another, from whichever you close first: that one takes what earlier years left as well.
- **`reopenYear`** takes that journal back and unlocks the last year that was closed. Its periods stay closed, for whoever may post to them to put it right.
- **A closed year stays as it was** when the company changes its `fiscalYearStart`. The next begins the day after it, so it may be a short one.
- **`configure`** sets the retained earnings account, and what becomes of [what a module posts late](#recording-from-a-module-ledgerjournalrecorder): `next-open`, the default, or `refuse`.
- **`Unsupported`** is what every call gives where the provider cannot close.

### What is still to be posted

Modules post after the event, so a period may be missing a posting that is on its way. `close`, `lock` and `closeYear` are refused (`ledger.postings-waiting`) while one is, or was given up on, and name up to ten. `waiting` lists them all.

The host says which of its subscribers post, and for what day, with `WaitingPostings.layer`. It reads the [outbox](../core/events.md#what-was-not-handled):

```ts
import { Layer, Option, Schema } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";

const Issued = DomainEvent.make(
  "shop.invoice.issued",
  Schema.Struct({ date: CalendarDate.CalendarDate }),
);

// Provide it with your outbox, to the ledger.
export const waitingPostings = WaitingPostings.layer([
  {
    name: "shop.post-invoices", // the subscriber's name
    events: [WaitingPostings.posted(Issued, ({ payload }) => Option.some(payload.date))],
  },
]);

console.log(Layer.isLayer(waitingPostings)); // true
```

A host whose modules post nothing provides `WaitingPostings.layerNone`. An event whose day or company cannot be told keeps every period from closing. A subscriber that posts many events together says what it has handled and not posted with `collected`.

## Balances (`./ledger/Balances`)

All are of the current company, and are added up from what was posted.

- **`trialBalance`** gives what each account came to at the end of a day, on the side it has more on, and the two totals, which are equal. Accounts that come to nothing are left out.
- **`activity`** gives what was posted to one account over some days, a page at a time, with its balance before and after. A balance is less than zero when there is more on the credit side.
- **`byDimension`** gives what was posted to each account over some days, by the values of one dimension: `byDimension({ dimension: "cost-centre", from, to })`. A row whose `valueId` is none has what was posted without the dimension, so the rows of an account add up to all of it. Journals that close a year are left out.

## Financial statements (`./ledger/FinancialStatements`)

What the company earned and spent over some days, what it has and owes at the end of one, and where its cash came from and went, in the order of its chart of accounts:

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as FinancialStatements from "@thomasfosterau/effect-biz/ledger/FinancialStatements";

const day = CalendarDate.CalendarDate.make;

export const yearEnd = Effect.gen(function* () {
  const statements = yield* FinancialStatements.FinancialStatements;
  const earned = yield* statements.profitAndLoss({
    from: day("2025-07-01"),
    to: day("2026-06-30"),
    comparedWith: [{ from: day("2024-07-01"), to: day("2025-06-30") }], // the year before
  });
  const position = yield* statements.balanceSheet({
    asAt: day("2026-06-30"),
    comparedWith: [day("2025-06-30")],
  });
  // One amount for each column: this year, then the one before.
  return { profit: earned.profit, netAssets: position.netAssets };
});

console.log(Effect.isEffect(yearEnd)); // true
```

- **Columns.** Every list of amounts has one for the days you ask for, then one for each of `comparedWith`, up to 12. Without days, a profit and loss is of the fiscal year to today, and a balance sheet is as at today.
- **Rows.** Each `section` lists a group and then what is in it, by code; `depth` says how far in a row is. A group's amounts are those of its accounts, so use `totals` rather than adding up the rows. An account that comes to nothing in every column is left out.
- **Signs.** An amount is more than zero on the side that its kind of account is on: income earned, an expense spent, something owed. A loss is a `profit` of less than zero.
- **Closing a year** changes nothing in a profit and loss, as its journals are left out. On a balance sheet it moves the profit to your retained earnings account. Until then that is in `currentEarnings`, and in `earlierEarnings` if it is of an earlier year.
- **They balance.** `netAssets` is equal to `totalEquity` in every column, and a statement is one reading of the ledger, whatever is posted meanwhile.
- **To see what is behind a figure,** ask `Balances.activity` for the row's account and the column's days. In a profit and loss, leave out the entries whose `source` is a `FiscalYear`: they close a year, or take that back.
- **Who may.** Whoever has `ledger:read`, as for the balances.

### The cash flow statement

`cashFlow` takes the same days as `profitAndLoss`. It starts from the profit, and takes what every other account changed by to come to the change in cash:

```ts
import { Effect, Option } from "effect";
import type * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as FinancialStatements from "@thomasfosterau/effect-biz/ledger/FinancialStatements";

export const cashThisYear = Effect.fn(function* (bank: Account.AccountId, van: Account.AccountId) {
  const accounts = yield* Accounts.Accounts;
  const statements = yield* FinancialStatements.FinancialStatements;
  // Once, when the company sets up its chart.
  yield* accounts.update(bank, { cashFlow: Option.some("cash") });
  yield* accounts.update(van, { cashFlow: Option.some("investing") });

  const { operating, investing, financing, change } = yield* statements.cashFlow();
  return { operating, investing: investing.totals, financing: financing.totals, change };
});

console.log(typeof cashThisYear); // "function"
```

- **Where an account is.** Where its `cashFlow` says; without one, equity is in `financing` and everything else in `operating`. Nothing is cash until you mark it, and until then every change in cash is zero.
- **Operating** is the `profit` with the `adjustments`: what was sold and not yet paid for, what was bought and not yet sold, and so on. Accumulated depreciation belongs here, which adds depreciation back.
- **Income or an expense of another part**, such as the gain on a van that was sold, is marked too. It is taken off in the `adjustments` and is in its own part instead.
- **Signs.** An amount is more than zero for cash that came in, whatever the kind of account.
- **It adds up.** `operating`, `investing` and `financing` come to `change`, which is what the accounts in `cash` changed by, and takes `opening` to `closing`. Moving money between two cash accounts changes nothing.
- **A mark counts for every year.** Changing one changes the statements of past years too.
- **Not told apart.** What exchange rates did to cash in another currency is in the part of the account it was posted to. What changed hands without cash, such as a van bought with a loan, is in both parts as if it had been paid.

## Writing a provider

Write each service's `Implementation` and pass it to the service's `make` ([Providers](../core/providers.md)). `./ledger/Rules` and `./ledger/Closing` have the rules above as functions, if you keep the ledger yourself. One that cannot close periods passes `Periods.unsupported` to `Periods.make`. Then run the contract over your layers:

```ts
import * as Auth from "@thomasfosterau/effect-auth";
import * as Testing from "@thomasfosterau/effect-biz/ledger/Testing";

const cases = Testing.contract({
  // Somebody whom your policies allow nothing.
  denied: Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", "nobody")),
  // Somebody who may do everything but post to a closed period.
  clerk: Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", "clerk")),
});

// Run each for a new company, as somebody who may do everything.
console.log(cases.every(({ name }) => name.length > 0)); // true
```

`AccountMappings` is apart from the ledger, and one provider will do for every company. effect-biz-orm has it; one of your own passes `Testing.mappingContract`.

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

[The CRM's guide](../crm/apis.md) has a complete host, with its caller and its services.

- **For one company.** Every request is for the caller's company.
- **Commands** are `POST /journals/{id}/post`, `POST /ledger-accounts/{id}/archive` and so on, with their input in `meta`. Those that change something need the `meta.revision` that it was read at, or `null` where there is none ([Revisions](../core/providers.md#revisions-revision)).
- **Reports** are `POST /ledger-accounts/trial-balance`, `/profit-and-loss`, `/balance-sheet` and `/cash-flow`, and `POST /ledger-accounts/{id}/activity`.
- **Periods** are under `/ledger-books`: a list of one, with `POST /ledger-books/close`, `/close-year`, `/waiting` and so on.
- **The account mapping** is under `/account-mappings`: a list of one, with `POST /account-mappings/set`, `/remove`, `/resolve` and `/readiness`.
- **Finding journals** takes `accountId`, `sourceId` and `reversesId` beside `filter`. RPC's `holding` takes several of each.
- **Retries.** Whatever makes something new takes an `Idempotency-Key`, so provide `JsonApi.layerIdempotency` with a store that lasts.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./ledger/Accounts`, `./ledger/Journals`, `./ledger/JournalRecorder`, `./ledger/Balances`, `./ledger/FinancialStatements`, `./ledger/Periods` | The services, each with its `make` for a provider. Each has an action catalogue (`actions`), but for two: the recorder uses that of `Journals`, and the financial statements that of `Balances`. |
| `./ledger/AccountMappings` | Which accounts modules post to: the service, with its `make` and its `actions`. |
| `./ledger/ExchangeAccounts` | What exchange gains and losses need accounts for, and the line that each is. |
| `./ledger/JournalLines` | What a module posts as the lines of a journal: each part to the account that is mapped for it. |
| `./ledger/PostingNeeds` | What modules post to accounts for, which the host answers. |
| `./ledger/Account`, `./ledger/AccountMapping`, `./ledger/Journal`, `./ledger/Balance`, `./ledger/FinancialStatement`, `./ledger/Period` | The entities, the commands' inputs, the queries and the reports. |
| `./ledger/AccountEvent`, `./ledger/AccountMappingEvent`, `./ledger/JournalEvent`, `./ledger/PeriodEvent` | The events, and their `auditTrail` lists for `AuditTrail.subscriber`. |
| `./ledger/Providers` | The services over several providers, each company with its own. |
| `./ledger/WaitingPostings` | What modules are still to post, which the host answers. |
| `./ledger/Rules`, `./ledger/Closing` | What is true of every ledger, and of closing one, for a provider that keeps one itself. |
| `./ledger/Testing` | The `contract` that every provider passes, and the `mappingContract` of one that keeps the account mapping. |
| `./ledger/HttpApi`, `./ledger/Rpc` | The services over JSON:API and RPC. |
