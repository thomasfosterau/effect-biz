# Invoicing

Invoices: what a company bills its customers, the tax on it, when it is due, and what it is in the company's own currency.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { Effect } from "effect";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";

export const add = Effect.gen(function* () {
  const invoices = yield* Invoices.Invoices;
  const { id } = yield* invoices.create({ name: "Example" });
  yield* invoices.update(id, { name: "Another example" });
  const { items } = yield* invoices.find({ search: "another" });
  return items.length;
});

console.log(Effect.isEffect(add)); // true
```

It says nothing of who keeps them. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/invoicing.md) runs this same program.
- **Somewhere else.** Each service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./invoicing/Invoice` | The `Invoice` entity. |
| `./invoicing/InvoiceEvent` | The domain events its commands record. |
| `./invoicing/Invoices` | The service, its actions, and the `make` and `Implementation` of a provider. |
