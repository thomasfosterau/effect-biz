# Payables

What a company owes: a payable for each thing due, what is outstanding of it, when it is due and how late it is; the bank accounts that it pays into; and the batches of payments that it makes.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { Array, Effect } from "effect";
import * as Payables from "@thomasfosterau/effect-biz/payables/Payables";

// What is past due, a line for each payee and currency.
export const late = Effect.gen(function* () {
  const payables = yield* Payables.Payables;
  const { asAt, rows } = yield* payables.ageing({ bands: [30, 60] });
  return Array.map(
    rows,
    ({ payeeId, overdue }) => `${payeeId} at ${asAt}: ${overdue.length} bands`,
  );
});

// Keeps everything of one bill from being paid.
export const holdBill = (billId: string) =>
  Effect.gen(function* () {
    const payables = yield* Payables.Payables;
    const { items } = yield* payables.find({
      eq: { entityKind: "Bill", entityId: billId, status: "open" },
    });
    return yield* Effect.forEach(
      items,
      ({ id, audit }) => payables.hold(id, "The goods came broken", audit.version),
      { concurrency: 1 },
    );
  });

console.log(Effect.isEffect(late)); // true
```

It says nothing of who keeps them. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1 ([its guide](../orm/payables.md)).
- **Somewhere else.** The service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## What is owed

Nobody enters a payable. It is made of a document, and for anything but a bill [a module says so](#what-other-modules-owe): when a [supplier's bill](../bills/README.md) is approved, each instalment of its payment schedule becomes a payable, and a credit note becomes one of kind `credit`, whose amount is positive too and takes off what is owed. When the bill is voided, they are `cancelled` from that day, or from the bill's own if that is later.

Each has the document it follows from (`entityKind` and `entityId`), the company's `number` for it, and the `reference` to quote when it is paid: the supplier's own number. `base` is its share of what the document came to in the company's base currency.

| Status | Meaning | What may be done |
| --- | --- | --- |
| `open` | it may be paid | `hold` |
| `paying` | a [batch](#payment-batches) is to pay it, so no other may | `hold` |
| `held` | it is owed, and not to be paid for now: somebody held it, or its bill is disputed | `release`, unless only a dispute holds it |
| `settled` | nothing is left of it | nothing |
| `cancelled` | it is owed no more | nothing |

What a [disputed](../bills/README.md) bill owes is `held` until the dispute ends, and `disputed` says since when. `release` only takes off what `hold` put there: where there are both, it stays held until both are gone.

Payables of a supplier that is merged into another move to the one that is left.

`outstanding` is what is left of it once its `settlements` are taken off: what each payment took. A payment that came back is still among them, and takes nothing off.

Voiding a bill that was paid, wholly or in part, leaves what was paid: it is a payable of its own, of kind `credit`, which names the first as its document. A later batch can take it off, or the supplier gives it back.

## What other modules owe

Net pay, an expense claim or a document of the host's own is owed once something says so with `PayableRecorder`. Call it from a subscriber to the event of whatever was approved:

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Money from "@thomasfosterau/effect-biz/Money";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PayableRecorder from "@thomasfosterau/effect-biz/payables/PayableRecorder";

interface Claim {
  readonly id: string;
  readonly number: string;
  readonly payeeId: Party.PartyId;
  readonly amount: Money.Money;
}

export const reimburse = ({ id, number, payeeId, amount }: Claim) =>
  Effect.gen(function* () {
    const recorder = yield* PayableRecorder.PayableRecorder;
    const day = CalendarDate.CalendarDate.make;
    return yield* recorder.record({
      entityKind: "ExpenseClaim",
      entityId: id,
      payeeId,
      number,
      date: day("2026-07-01"),
      instalments: [{ amount, dueOn: day("2026-07-08") }],
      // What it came to in the company's own currency, as the ledger has it.
      base: amount,
    });
  });
```

- **A document is owed once.** Recording it again gives the payables there are, so an event that is delivered twice does no harm.
- **`cancel`** says that it was taken back. What was paid of it by then is a credit of the payee's. A document that is not recorded yet is `NotFound`: try again later.
- **It takes `payable:record`**, which nobody needs but the system principal of such a subscriber, and is not on the web APIs.
- **Nothing here posts what is owed**: whatever owes it does, and the host says where to with [`postPayments`](ledger.md). Where the account depends on what the payee is in the accounts, give the same `accountCategory` here.

## Ageing

`ageing` says what the current company owes each payee as at a day, which is today unless given. Each row is one payee in one currency: what is not past due, what is past due in each band, and the total. The bands are the last days of each, `[30, 60, 90]` unless given, and what is later than all of them is last.

- What is due on the day itself is not past due.
- Credits are taken off in the band of their own due day, so an amount may be below zero.
- What is held is in it, as it is owed.
- Amounts of different currencies are never added up.
- A day that has passed is given as it is now known. A bill that is approved today and dated last month is in last month's ageing, and one that was voided since is still in the days before that.

## Payees' accounts

`PayeeAccounts` keeps the bank accounts that the company pays into. They are not on a party's profile: they have a service and permissions of their own.

```ts
import { Effect, Redacted } from "effect";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import type * as PayeeAccount from "@thomasfosterau/effect-biz/payables/PayeeAccount";
import * as PayeeAccounts from "@thomasfosterau/effect-biz/payables/PayeeAccounts";

export const enter = (payeeId: Party.PartyId, holder: string, iban: string) =>
  PayeeAccounts.PayeeAccounts.use((accounts) =>
    accounts.add({
      payeeId,
      currency: Currency.make("EUR"),
      details: Redacted.make({
        holder,
        account: new Identifier.Identifier({ scheme: "IBAN", value: iban }),
      }),
    }),
  );

// Somebody else does this, once they have asked the payee.
export const verify = (id: PayeeAccount.PayeeAccountId) =>
  PayeeAccounts.PayeeAccounts.use((accounts) => accounts.verify(id));

console.log(PayeeAccounts.actions.action("verify")); // "payee-account:verify"
```

| Status       | Meaning                                                    | What may be done   |
| ------------ | ---------------------------------------------------------- | ------------------ |
| `unverified` | nobody else has checked it yet, so nothing is paid into it | `verify`, `retire` |
| `verified`   | it may be paid into                                        | `retire`           |
| `retired`    | it is not to be paid into any more                         | nothing            |

- **An account never changes.** A payee who moves banks gets another one, and the old one is retired. So a payment that names an account says for good where the money went.
- **A second person verifies it.** Whoever entered an account may not (`payables.own-payee-account`). A business of one person can allow it with `PayablesSettings`, and then one person alone can send money to an account of their choice.
- **Its numbers are shown only by `reveal`**, which needs `payee-account:reveal` and records `payables.payee-account.revealed`. Everything else shows the `scheme` and the `ending` of the number: four characters at most, and never more than a third of it. Whoever verifies accounts needs to see them, so give them both permissions.
- **What a number looks like is for a locale to say.** `account`, and `bank` where the number does not say which, are [identifiers](../core/localisation.md) under a scheme that the host's locales check. A scheme that none of them knows takes any number.
- **They are `Redacted` in memory**, so a log line has no numbers in it, and no error or event does either. Over HTTP and RPC, `add` takes them and `reveal` answers with them as plain JSON: serve both over TLS, and log no bodies.

Accounts of a payee that is merged into another move to the one that is left.

## Payment batches

A batch is what the company pays several payees in one go, usually through a file that its bank takes.

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Payable from "@thomasfosterau/effect-biz/payables/Payable";
import type * as PaymentBatch from "@thomasfosterau/effect-biz/payables/PaymentBatch";
import * as PaymentBatches from "@thomasfosterau/effect-biz/payables/PaymentBatches";

export const pay = (bill: Payable.PayableId, credit: Payable.PayableId) =>
  Effect.gen(function* () {
    const batches = yield* PaymentBatches.PaymentBatches;
    const { id } = yield* batches.create({
      payables: [{ payableId: bill }, { payableId: credit }],
      payOn: CalendarDate.CalendarDate.make("2026-07-31"),
    });
    return yield* batches.submit(id);
  });

// Once it is approved: give the file to the bank, and then say what the bank did.
export const settle = (id: Payable.PaymentBatchId, refused: PaymentBatch.Refusal) =>
  Effect.gen(function* () {
    const batches = yield* PaymentBatches.PaymentBatches;
    const file = yield* batches.export(id); // `content` is `Redacted`
    yield* batches.confirm(id, { rejected: [refused] });
    return file.name;
  });

console.log(PaymentBatches.actions.action("export")); // "payment-batch:export"
```

| Status      | Meaning                                    | What may be done             |
| ----------- | ------------------------------------------ | ---------------------------- |
| `draft`     | it is being put together                   | `update`, `submit`, `cancel` |
| `submitted` | it waits for approval                      | `revise`, `cancel`           |
| `approved`  | it may be exported                         | `export`, `revise`, `cancel` |
| `exported`  | the bank may have it                       | `export` again, `confirm`    |
| `completed` | the bank paid it, but for what it rejected | `returnPayment`              |
| `cancelled` | it was dropped                             | nothing                      |

- **A payable is in one batch at a time**, from when the batch is a draft. Two people who pick one at once don't both get it.
- **Each payee is paid once** for all of theirs in the batch, less the credits, into a verified account. One who has several in the currency needs one of them among `accounts`. What credits are left for another batch is up to whoever picks them: nothing takes one off by itself.
- **Part of a payable may be paid**, and the rest stays owed.
- **It is approved by the company's [policy](../workflow/approvals.md)** for a `PaymentBatch`, which sees its `amount`. A company needs one: without it, a batch is refused (`approval.no-policy`).
- **What is wrong by then is refused** (`payables.batch-not-payable`), both when it is submitted and when it is exported: a payable that was held or cancelled, or an account that was retired.
- **An exported batch is never cancelled**, as the bank may have its file. If the bank never got it, confirm it with every payment rejected. Exporting it again gives the same file, and each time is in the audit trail: give the bank only one of them.
- **What is rejected is `open` again**, and so is what a payment that came back had paid. Pay it in another batch.
- **Nobody here knows what the bank did** until somebody says so with `confirm`. Of a batch in another currency it also keeps the rate and what each payment cost in the company's own: give `rate` what the bank gave, or `ExchangeRates` is asked for the day's.

### The file

`BankFiles` writes the file. Every country's banks take a layout of their own, so the host gives this service, over its own code or a locale's. It is given the payments with the name and the numbers of each payee as `Redacted`, and answers with a file whose content is `Redacted` too. `BankFiles.layerNone` is for a host that writes none: then a batch can't be exported.

The company's own account isn't kept here: whoever writes the layout knows it by the batch's `companyId`.

## In the ledger

[`./payables/LedgerLink`](ledger.md) posts each payment that the bank made, with what the exchange rate made of it, and takes it back when its money comes back.

## Events

`payables.payee-account.added`, `verified`, `retired` and `revealed` name the account, the payee and the currency, and say nothing of the numbers, not even how they end.

`payables.payment-batch.created`, `updated`, `submitted`, `approved`, `rejected`, `exported`, `completed` and `cancelled` name the batch and say what it comes to. `payment-returned` names the payment and the payee as well.

`payables.payable.settled` and `payables.payable.reopened` say that a payment took something off a payable, or came back: the document, the payment, the amount and what is left. `payables.payable.recorded` and `payables.payable.cancelled` say what is owed to whom, for which document and by when. `held` and `released` name the payable, when the first thing holds it and the last lets it go. None carries the payee's reference or the reason of a hold.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./payables/Payables` | The service, its `actions`, and the `make` and `Implementation` of a provider. |
| `./payables/PayableRecorder` | The service that other modules say what they owe with. |
| `./payables/Payable` | The `Payable` entity, and how its status follows from it. |
| `./payables/Ageing` | What an ageing is asked for and answers. Its bands are `./AgeingBands`. |
| `./payables/PayableEvent` | The events, and their `auditTrail` list for `AuditTrail.subscriber`. |
| `./payables/PayeeAccounts` | The service of payees' accounts, its `actions`, and the `make` and `Implementation` of a provider. |
| `./payables/PayeeAccount` | The `PayeeAccount` entity, and the `Details` that it does not show. |
| `./payables/PayeeAccountEvent` | The events of payees' accounts, and their `auditTrail` list. |
| `./payables/PaymentBatches` | The service of payment batches, its `actions`, and the `make` and `Implementation` of a provider. |
| `./payables/PaymentBatch` | The `PaymentBatch` entity, its payments, and how its status follows from it. |
| `./payables/PaymentBatchEvent` | The events of payment batches, and their `auditTrail` list. |
| `./payables/BankFiles` | The port that writes a batch as a file for a bank. |
| `./payables/LedgerLink` | The subscriber that [posts payments to the ledger](ledger.md). |
| `./payables/PayablesSettings` | What the host decides: whether somebody may verify an account they entered. |
| `./payables/HttpApi`, `./payables/Rpc` | The services over [JSON:API and RPC](../core/api.md). `./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer. |
