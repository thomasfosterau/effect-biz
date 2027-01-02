# Tax

A company's tax codes and their rates by date, which code a line gets, and the calculation of the tax on a document. It knows no country's rules: you say what the codes are.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { BigDecimal, Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
import * as Taxes from "@thomasfosterau/effect-biz/tax/Taxes";
import * as TaxSettings from "@thomasfosterau/effect-biz/tax/TaxSettings";

const AUD = Currency.make("AUD");

export const setUp = Effect.gen(function* () {
  const { id: taxCodeId } = yield* TaxCodes.TaxCodes.use((codes) =>
    codes.create({
      code: "GST",
      name: "GST on sales",
      use: "sales",
      kind: "taxable",
      rates: [
        {
          from: CalendarDate.CalendarDate.make("2000-07-01"),
          percentage: new Percentage.Percentage({ value: Decimal.make("10") }),
        },
      ],
    }),
  );
  // Every sale gets that code, unless another rule is closer.
  yield* TaxSettings.TaxSettings.use((settings) =>
    settings.configure({ rules: [{ use: "sales", taxCodeId }] }),
  );
});

// The tax in a price of $110.00.
export const taxInPrice = Effect.gen(function* () {
  const taxes = yield* Taxes.Taxes;
  const { tax } = yield* taxes.calculate({
    use: "sales",
    on: CalendarDate.CalendarDate.make("2026-06-30"),
    currency: AUD,
    isTaxInclusive: true,
    lines: [{ id: "1", amount: Money.make(Decimal.make("110"), AUD) }],
  });
  return BigDecimal.format(tax.amount); // "10"
});

console.log(Effect.isEffect(setUp), Effect.isEffect(taxInPrice)); // true true
```

The tenant's current company (`Tenancy.withCompany`) is the one whose codes these are. The host provides the services:

- **`TaxCodes` and `TaxSettings` in your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/tax.md) runs this example.
- **`TaxCodes` and `TaxSettings` somewhere else.** Each has a `make` that takes what a provider does ([Providers](../core/providers.md)).
- **`Taxes`** is `Taxes.layer`, which works out tax from those two. Where tax depends on more than they hold, such as the address goods are shipped to, provide a `Taxes` of your own over a tax engine's API.

## Tax codes

A code is for `sales` or for `purchases`, and has a `kind`:

| `kind`       | What it is for                                     |
| ------------ | -------------------------------------------------- |
| `taxable`    | What is taxed at the code's rate.                  |
| `zero-rated` | What is within the tax, at nothing: often exports. |
| `exempt`     | What is not taxed at all.                          |

The last two come to no tax either way. They are kept apart because tax returns ask for each.

A `taxable` code has its `rates` by date, and each document takes the one of its own day (`tax.no-rate` before the first). When a rate changes, add the new one to those there are, and leave the old ones for documents that are dated before it.

A code's `code` is unique within the company, whatever its case. It, the `use` and the `kind` never change. Archived codes still tax the lines that name them. A code that a rule gives can't be archived (`tax.code-in-use`).

## Which code a line gets

A line may name its `taxCodeId`. Otherwise it gets the code that the company's rules in `TaxSettings` give. A rule is for a `use`, and may have two conditions:

- `treatment`: the customer's or supplier's `taxTreatment`, from [their profile](../party/parties.md#trading-terms-profiles), such as `export`.
- `category`: the line's tax category, which comes from the product.

Of the rules that match, one with a treatment comes before one without, and then one with a category before one without. A rule with neither is for everything else of its use. A line that no rule matches is refused with `tax.no-code`, rather than left without tax.

`configure` replaces all of the rules when it is given any. No two may be for the same lines (`tax.duplicate-rule`), and each gives a code of the company's for its use, one that is not archived (`tax.unknown-code`).

## Rounding

The `basis` in `TaxSettings` says what is rounded:

- **`document`**, unless the company sets the other: the lines of each code are taxed together, and that is rounded once. The odd cents go to the lines, so that they add up to it.
- **`line`**: the tax of each line is rounded, and the document's is their sum.

Two lines of $0.55 at 10% come to $0.11 by document and to $0.12 by line. How a fraction is rounded is the company's own `rounding` mode, to the currency's minor units.

A document comes to the same whether its prices include tax or not. Amounts have to be in whole minor units (`core.money-scale`) of the document's currency (`core.currency-mismatch`).

The calculation is `Calculation.calculate`, a pure function. Its answer has the tax on each line, and for each code what it was charged on and what it came to, for a tax invoice, a return and the ledger. Nothing here keeps it: whoever raises an invoice keeps the one it was issued with.

## In the company's own currency

`Conversion.convert` gives what a document and its tax come to at an exchange rate, for the ledger. What is owed and the tax of each code are converted and rounded, and the net is what is left. The lines share the net, so that everything adds up to the cent.

## Quotations and orders

`SalesTax.layer` fills sales' `TaxEstimates`, so that [quotations and orders](../sales/README.md) show the tax to expect. It reads the customer's treatment from their profile. A document has no estimate while a line of it has no code, or the code has no rate yet.

It reads as the system principal `tax.estimate` (`SalesTax.NAME`), because whoever writes a quotation may not see the tax settings. Permit it `tax-code:list`, `tax-settings:read` and `customer-profile:read`: without them, quotations can't be written (`Unavailable`).

## Crediting a document

`Crediting.credit` says what crediting some of a document's lines takes off its tax, and off what it comes to in the company's own currency. It is given the document's `Calculation` and `Conversion` and those of what was credited before, and refuses more than is left of a line (`tax.over-credited`). Nothing is taxed again: the parts of a document add up to it exactly, in both currencies. [Credit notes](../invoicing/credit-notes.md) use it.

## Accounts

What posts an invoice or a bill asks the company's [account mapping](../ledger/README.md) which account the tax goes to:

| Purpose         | What is posted to it                           |
| --------------- | ---------------------------------------------- |
| `tax.collected` | The tax charged to customers.                  |
| `tax.paid`      | The tax paid to suppliers that can be claimed. |

Give `TaxAccounts.needs` to the host's `PostingNeeds.layer`. A mapping's rule may be for one code, with the condition `taxCode`. `TaxAccounts.accountOf(code)` is what to resolve. Nothing here posts: whatever bills or is billed does, as [invoicing](../invoicing/ledger.md) and [bills](../bills/ledger.md).

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./tax/Taxes` | The service that works out the tax on a document, and its `layer`. |
| `./tax/Calculation` | The calculation, and its answer. |
| `./tax/Conversion` | What a document and its tax come to in the company's own currency. |
| `./tax/TaxCodes`, `./tax/TaxSettings` | The services that keep what it needs, their `actions`, and the `make` and `Implementation` of a provider. |
| `./tax/TaxCode`, `./tax/Settings` | The entities, the commands' inputs, and the rules. |
| `./tax/SalesTax` | Estimates for sales. |
| `./tax/TaxAccounts` | What tax is posted for. |
| `./tax/TaxCodeEvent`, `./tax/SettingsEvent` | The events, and their `auditTrail` lists for `AuditTrail.subscriber`. |
| `./tax/HttpApi`, `./tax/Rpc` | The services over [JSON:API and RPC](../core/api.md). `./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer. |
