# Receivables

What customers owe a company: a receivable for each thing due, what is set against it, and how late it is.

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

Nobody enters a receivable. It is made of a document: when an [invoice](../invoicing/README.md) is issued, each instalment of its payment schedule becomes one. A [credit note](../invoicing/credit-notes.md) becomes one of kind `credit`, whose amount is positive too, and is set against its own invoice at once, the earliest instalment first. What that invoice has no room for stays there for another.

Each has the document it follows from (`entityKind` and `entityId`) and its `number`. `outstanding` is what is left of it. `base` and `outstandingBase` are the same in the company's base currency, at the document's own rate.

| Status      | Meaning                                         |
| ----------- | ----------------------------------------------- |
| `open`      | some of it is left                              |
| `settled`   | nothing is left: it is paid, or the credit used |
| `cancelled` | its document was voided                         |

When a document is voided, its receivables are cancelled from that day, or from the document's own if that is later. What was set against them is undone, and is the customer's to use again.

Receivables of a customer that is merged into another move to the one that is left.

Payments can't be recorded yet, so only credit notes settle an invoice.

## Allocations

`Allocations.create` sets some of a credit against something owed: as much as the two allow, unless an `amount` is given. The two are of one customer and company, and in one currency. It counts from today unless given a day, and never from before either.

- More than is left of either is refused (`receivables.over-allocated`), also when two are made at once.
- `undo` gives the amount back to both. An allocation that is undone is kept, with who did it and the day.
- `base` is what it takes off what is owed in the base currency, and `creditBase` what it takes off the credit, each at its own rate. The difference is what the exchange rate did between them, and nothing posts it yet.

## Ageing

`ageing` says what each customer owes the current company as at a day, which is today unless given. Each row is one customer in one currency: what is not past due, what is past due in each band, the `credit` they have not used, and the total, from which it is taken. The bands are the last days of each, `[30, 60, 90]` unless given, and what is later than all of them is last.

- What is due on the day itself is not past due.
- Amounts of different currencies are never added up.
- A day that has passed is given as it is now known. An invoice that is issued today and dated last month is in last month's ageing, and one that was settled since is still owed in the days before that.

## Events

`receivables.receivable.recorded`, `.settled`, `.reopened` and `.cancelled` say what a customer owes, for which document and by when. `receivables.allocation.created` and `.undone` say what was set against what. `ReceivableEvent.auditTrail` and `AllocationEvent.auditTrail` list them for `AuditTrail.subscriber`.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./receivables/Receivables`, `./receivables/Allocations` | The services, their `actions`, and the `make` and `Implementation` of a provider. |
| `./receivables/Receivable`, `./receivables/Allocation` | The entities, and how their status follows from them. |
| `./receivables/Ageing` | What an ageing is asked for and answers. Its bands are `./AgeingBands`. |
| `./receivables/ReceivableEvent`, `./receivables/AllocationEvent` | The events. |
| `./receivables/HttpApi`, `./receivables/Rpc` | The services over [JSON:API and RPC](../core/api.md). `./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer. |
