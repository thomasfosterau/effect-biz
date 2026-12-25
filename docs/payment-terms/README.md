# Payment terms

When a document is due, in how many instalments, and what paying early takes off.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { BigDecimal, Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";

export const deposit = Effect.gen(function* () {
  const terms = yield* PaymentTerms.PaymentTerms;
  yield* terms.create({
    code: "DEPOSIT30",
    name: "30% now, and the rest 30 days from the end of the month",
    instalments: [
      { parts: 30, due: { _tag: "Days", days: 0 } },
      { parts: 70, due: { _tag: "EndOfMonth", days: 30 } },
    ],
  });
  const { instalments } = yield* terms.schedule({
    code: "DEPOSIT30",
    on: CalendarDate.CalendarDate.make("2026-06-10"),
    total: Money.make(Decimal.make("99.99"), Currency.make("AUD")),
  });
  return instalments.map(({ dueOn, amount }) => `${dueOn} ${BigDecimal.format(amount.amount)}`);
});

console.log(Effect.isEffect(deposit)); // true
```

It says nothing of who keeps them. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/payment-terms.md) runs this same program.
- **Somewhere else.** The service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## Terms

Every instalment has a `due`, counted from the document's own day:

| `due` | When |
| --- | --- |
| `Days` | A number of days after the document. |
| `EndOfMonth` | A number of days after the last day of the document's month. |
| `DayOfMonth` | A day of a later month: the 20th of the next. In a month that is too short it is the last day. |

Its `parts` are its share against the others': 30 and 70, or 1, 1 and 1 for thirds. Terms without instalments have one.

`earlyPayment` is a percentage off for paying the whole document within a number of days.

## Schedules

`schedule` works out the day and the amount of each instalment, and what paying early takes off. The instalments always add up to the total: thirds of 100.00 are 33.34, 33.33 and 33.33. `PaymentTerm.schedule` is the same as a pure function.

A schedule isn't kept. Changing the terms changes what `schedule` says from then on, so whoever raises an invoice keeps the one it was issued with.

## Codes

Documents and [profiles](../party/parties.md#trading-terms-profiles) name terms by their `code`, such as `NET30`. It is unique within the tenant, whatever its case, and never changes. Archived terms keep theirs, and documents that name them are still scheduled.

A customer's profile gives the code for their quotations and [sales orders](../sales/orders.md#payment-terms). A supplier's gives it for [purchase orders](../purchasing/orders.md#payment-terms). Nothing checks a code when it is written down: `named` and `schedule` refuse one that no terms have, with `payment-terms.unknown-code`.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./payment-terms/PaymentTerms` | The service, its `actions`, and the `make` and `Implementation` of a provider. |
| `./payment-terms/PaymentTerm` | The `PaymentTerm` entity, the commands' inputs, and the calculation. |
| `./payment-terms/PaymentTermEvent` | The events, and their `auditTrail` list for `AuditTrail.subscriber`. |
| `./payment-terms/HttpApi`, `./payment-terms/Rpc` | The service over [JSON:API and RPC](../core/api.md). `./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer. |
