# Receivables

What customers owe a company and what they have paid: a receivable for each thing due, what is set against it, and how late it is.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { Array, Effect } from "effect";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Allocations from "@thomasfosterau/effect-biz/receivables/Allocations";
import * as Receivables from "@thomasfosterau/effect-biz/receivables/Receivables";

// What is past due, a line for each customer and currency.
export const late = Effect.gen(function* () {
  const receivables = yield* Receivables.Receivables;
  const { asAt, rows } = yield* receivables.ageing({ bands: [30, 60] });
  return Array.map(
    rows,
    ({ customerId, overdue }) => `${customerId} at ${asAt}: ${overdue.length} bands`,
  );
});

// Uses a customer's oldest credit for what they have owed the longest.
export const useCredit = Effect.fnUntraced(function* (customerId: Party.PartyId) {
  const receivables = yield* Receivables.Receivables;
  const allocations = yield* Allocations.Allocations;
  const oldest = Effect.fnUntraced(function* (kind: "owed" | "credit") {
    const eq = { customerId, kind, status: "open" } as const;
    const { items } = yield* receivables.find({ eq, sort: [{ field: "dueOn" }] });
    return yield* Effect.fromOption(Array.head(items));
  });
  const [owed, credit] = [yield* oldest("owed"), yield* oldest("credit")];
  return yield* allocations.create({ owedId: owed.id, creditId: credit.id });
});

console.log(Effect.isEffect(late)); // true
```

It says nothing of who keeps them. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1 ([its guide](../orm/receivables.md)).
- **Somewhere else.** Each service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## What is owed

Nobody enters a receivable. It is made of a document: when an [invoice](../invoicing/README.md) is issued, each instalment of its payment schedule becomes one. A [credit note](../invoicing/credit-notes.md) becomes one of kind `credit`, whose amount is positive too, and is set against its own invoice at once, the earliest instalment first. What that invoice has no room for stays there for another. So is a [payment](#payments) of theirs a `credit`, and a refund something `owed`.

Each has the document it follows from (`entityKind` and `entityId`) and its `number`. `outstanding` is what is left of it. `base` and `outstandingBase` are the same in the company's base currency, at the document's own rate.

| Status      | Meaning                                         |
| ----------- | ----------------------------------------------- |
| `open`      | some of it is left                              |
| `settled`   | nothing is left: it is paid, or the credit used |
| `cancelled` | its document was voided                         |

When a document is voided, its receivables are cancelled from that day, or from the document's own if that is later. What was set against them is undone, and is the customer's to use again.

Receivables of a customer that is merged into another move to the one that is left.

## Payments

`CustomerPayments.record` writes down money that came in, and `refund` money that went back. They move no money: a transfer has arrived already, and a card is charged by [`Payments`](../core/payments.md).

```ts
import { Effect } from "effect";
import type * as Money from "@thomasfosterau/effect-biz/Money";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as CustomerPayment from "@thomasfosterau/effect-biz/receivables/CustomerPayment";
import * as CustomerPayments from "@thomasfosterau/effect-biz/receivables/CustomerPayments";

// A card that was charged online, however often the provider says so.
export const charged = Effect.fnUntraced(function* (
  customerId: Party.PartyId,
  amount: Money.Money,
  reference: string,
) {
  const payments = yield* CustomerPayments.CustomerPayments;
  return yield* payments.record({
    customerId,
    amount,
    method: "card",
    externalKey: CustomerPayment.ExternalKey.make(`shop/${reference}`),
    allocatedTo: "earliest-due",
  });
});

console.log(typeof charged); // "function"
```

- **What it is for** is `allocatedTo`: the receivables given, each with an amount if not all of it, or `"earliest-due"` for whatever is open in that currency. What is left over, or all of it when nothing is given, stays on the customer's account as a credit, to allocate later.
- **A refund** is set against the credits it pays back. To give back a payment that was too much, name that payment's receivable.
- **An `externalKey` is recorded once** for a company. The same key again gives back the payment that is there, so a message that arrives twice is harmless. With another customer, kind or amount it is refused (`receivables.external-key-taken`).
- **In another currency**, `base` is what the bank made of it in the company's own. Unless given, it is worked out at the day's [exchange rate](../exchange-rates/README.md).
- **`void`** takes back one that bounced or was a mistake, with everything it was set against.
- **A payment taken online** is recorded by [`OnlinePayments`](#payments-taken-online).
- The company numbers them by its number sequence for `CustomerPayment.documentType`.

Once all of an invoice is settled, and not by its own credit notes alone, [invoicing](../invoicing/README.md) says that it is paid.

What is posted to the general ledger is in [its own guide](ledger.md), and so is [how much of a sales order was paid](sales.md).

### Payments taken online

`OnlinePayments.record` and `OnlinePayments.refund` record what was made through [`Payments`](../core/payments.md), with the provider's own id as the external key. Call them with what a webhook tells of, and with what the provider lists when you look for any that were missed: each is recorded once.

```ts
import { Effect } from "effect";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import { PaymentIntent } from "@thomasfosterau/effect-biz/Payments";
import * as OnlinePayments from "@thomasfosterau/effect-biz/receivables/OnlinePayments";

// A webhook says only which payment: ask the provider for it.
export const onPayment = Effect.fnUntraced(function* (id: string, customerId: Party.PartyId) {
  const intent = yield* PaymentIntent.retrieve(id);
  return yield* OnlinePayments.record(intent, {
    provider: "stripe",
    minorUnits: Currency.minorUnits, // `StripePayments.minorUnits` for Stripe
    customerId,
    method: "card",
    allocatedTo: "earliest-due",
  });
});

console.log(typeof onPayment); // "function"
```

Only one that succeeded is recorded: of any other, the answer is `None`. The day is today unless given. Verify the webhook's signature first.

## Allocations

`Allocations.create` sets some of a credit against something owed: as much as the two allow, unless an `amount` is given. The two are of one customer and company, and in one currency. It counts from today unless given a day, and never from before either.

- More than is left of either is refused (`receivables.over-allocated`), also when two are made at once.
- `undo` gives the amount back to both. An allocation that is undone is kept, with who did it and the day.
- `base` is what it takes off what is owed in the base currency, and `creditBase` what it takes off the credit, each at its own rate. The difference is what the exchange rate did between them.

## Ageing

`ageing` says what each customer owes the current company as at a day, which is today unless given. Each row is one customer in one currency: what is not past due, what is past due in each band, the `credit` they have not used, and the total, from which it is taken. The bands are the last days of each, `[30, 60, 90]` unless given, and what is later than all of them is last.

- What is due on the day itself is not past due.
- Amounts of different currencies are never added up.
- A day that has passed is given as it is now known. An invoice that is issued today and dated last month is in last month's ageing, and one that was settled since is still owed in the days before that.

## Statements

`statement` is a customer's account with the current company from one day to another, which is today unless given: what they owed before, each document and payment with the balance after it, and what they owe at the end. There is an account for each currency. A balance below zero is what the company owes them.

An invoice is one line, whatever its instalments. One that was voided has a second line on the day it was, with `isTakenBack`. Allocations are not on it, as they change nothing of what the customer owes in all.

## Credit limits

[Sales](../sales/orders.md#confirming-credit-and-holds) holds an order that would take a customer past their credit limit. It asks its `CreditExposure` port what they owe already, which receivables can answer: [`SalesLink.layerCreditExposure`](../orm/receivables.md#credit-limits) does, from your own database.

## Events

`receivables.receivable.recorded`, `.settled`, `.reopened` and `.cancelled` say what a customer owes, for which document and by when. `receivables.allocation.created` and `.undone` say what was set against what, and `receivables.customer-payment.recorded` and `.voided` what was paid and paid back. None carries the payment's reference or external key. `ReceivableEvent.auditTrail`, `AllocationEvent.auditTrail` and `CustomerPaymentEvent.auditTrail` list them for `AuditTrail.subscriber`.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./receivables/Receivables`, `./receivables/Allocations`, `./receivables/CustomerPayments` | The services, their `actions`, and the `make` and `Implementation` of a provider. |
| `./receivables/Receivable`, `./receivables/Allocation`, `./receivables/CustomerPayment` | The entities, and how their status follows from them. |
| `./receivables/Ageing` | What an ageing is asked for and answers. Its bands are `./AgeingBands`. |
| `./receivables/ReceivableEvent`, `./receivables/AllocationEvent`, `./receivables/CustomerPaymentEvent` | The events. |
| `./receivables/Statement` | What a statement is asked for and answers. |
| `./receivables/OnlinePayments` | Recording what was paid through `Payments`. |
| `./receivables/LedgerLink` | [Payments in the general ledger](ledger.md). |
| `./receivables/SalesLink` | [How much of a sales order was paid](sales.md). |
| `./receivables/HttpApi`, `./receivables/Rpc` | The services over [JSON:API and RPC](../core/api.md). `./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer. |
