# Payables

What a company owes: a payable for each thing due, what is outstanding of it, when it is due and how late it is.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { Array, Effect } from "effect";
import * as Payables from "@thomasfosterau/effect-biz/payables/Payables";

/** What is past due, a line for each payee and currency. */
export const late = Effect.gen(function* () {
  const payables = yield* Payables.Payables;
  const { asAt, rows } = yield* payables.ageing({ bands: [30, 60] });
  return Array.map(
    rows,
    ({ payeeId, overdue }) => `${payeeId} at ${asAt}: ${overdue.length} bands`,
  );
});

/** Keeps everything of one bill from being paid. */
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

Nobody enters a payable. It is made of a document: when a [supplier's bill](../bills/README.md) is approved, each instalment of its payment schedule becomes a payable, and a credit note becomes one of kind `credit`, whose amount is positive too and takes off what is owed. When the bill is voided, they are `cancelled` from that day, or from the bill's own if that is later.

Each has the document it follows from (`entityKind` and `entityId`), the company's `number` for it, and the `reference` to quote when it is paid: the supplier's own number. `base` is its share of what the document came to in the company's base currency.

| Status      | Meaning                                | What may be done |
| ----------- | -------------------------------------- | ---------------- |
| `open`      | it may be paid                         | `hold`           |
| `held`      | it is owed, and not to be paid for now | `release`        |
| `cancelled` | it is owed no more                     | nothing          |

Payables of a supplier that is merged into another move to the one that is left.

Nothing pays a payable yet, so what is open stays outstanding until its bill is voided.

## Ageing

`ageing` says what the current company owes each payee as at a day, which is today unless given. Each row is one payee in one currency: what is not past due, what is past due in each band, and the total. The bands are the last days of each, `[30, 60, 90]` unless given, and what is later than all of them is last.

- What is due on the day itself is not past due.
- Credits are taken off in the band of their own due day, so an amount may be below zero.
- What is held is in it, as it is owed.
- Amounts of different currencies are never added up.
- A day that has passed is given as it is now known. A bill that is approved today and dated last month is in last month's ageing, and one that was voided since is still in the days before that.

## Events

`payables.payable.recorded` and `payables.payable.cancelled` say what is owed to whom, for which document and by when. `held` and `released` name the payable. None carries the payee's reference or the reason of a hold.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./payables/Payables` | The service, its `actions`, and the `make` and `Implementation` of a provider. |
| `./payables/Payable` | The `Payable` entity, and how its status follows from it. |
| `./payables/Ageing` | What an ageing is asked for and answers, and its bands. |
| `./payables/PayableEvent` | The events, and their `auditTrail` list for `AuditTrail.subscriber`. |
| `./payables/HttpApi`, `./payables/Rpc` | The service over [JSON:API and RPC](../core/api.md). `./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer. |
