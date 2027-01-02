# Invoicing

Invoices: what a company bills its customers, the tax on it, when it is due, and what it is in the company's own currency.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { BigDecimal, Effect, Option } from "effect";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import * as Money from "@thomasfosterau/effect-biz/Money";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";

// Bills a customer for a day's work, due on the terms they have.
export const billDay = Effect.fnUntraced(function* (customerId: Party.PartyId) {
  const invoices = yield* Invoices.Invoices;
  const amount = Money.make(Decimal.make("960"), Currency.make("AUD"));
  const draft = yield* invoices.create({
    customerId,
    lines: [{ description: "Consulting, one day", amount }],
  });
  const { number, total } = yield* invoices.issue(draft.id);

  return `${Option.getOrThrow(number)}: ${BigDecimal.format(total.amount)}`;
});

console.log(Invoices.actions.action("issue")); // "invoice:issue"
```

It says nothing of who keeps them. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/invoicing.md) runs this same program.
- **Somewhere else.** `Invoices.make` takes what a provider does ([Providers](../core/providers.md)).

## An invoice's life

| Status | What may be done |
| --- | --- |
| `draft` | `update`, `issue`, `archive`. It has no number. |
| `issued` | `void`, `recordPaid`, and [credit notes](credit-notes.md). Nothing else on it changes, whatever becomes of the customer, the company, a product or a rate. |
| `voided` | `archive`. It keeps its number, which is not used again. |

`issue` takes the next number of the company's `NumberSequence` for `Invoice.documentType`, in the same unit of work, so that an invoice that is refused leaves no gap ([Numbering](../core/numbering.md)). A sequence that starts again each year goes by the day it is when the invoice is issued, and not by a `date` that you give it.

It is for today in the company's time zone, unless it is given a `date`. An issued invoice keeps the customer (`billTo`) and the company (`issuer`) as they were.

`void` takes one back, on today or the day it is given (`on`), which is never before the invoice's own (`invoicing.void-before-date`). One that has a credit note is not voided (`invoicing.credited`).

## Lines

A line is for a variant from the catalogue, or has a `description` of something that is not in it. It comes to its `amount`, or to its `quantity` at its `unitPrice`, rounded as the company rounds. Given all three, as after a discount, the `amount` counts.

Invoicing sets no prices: [the catalogue](../catalogue/README.md) and [sales](../sales/README.md) do. What a line takes from its product unless it is given is the description, the `taxCategory` and the `accountCategory`. Products that are discontinued or archived can still be billed.

A line can have `dimensions`, such as its cost centre or its project, which [the ledger](ledger.md) tells what was sold apart by. A credit note's lines have those of the lines they take off. Nothing here checks them.

`source` names the line of another document that a line bills, such as a sales order's. Find an order's invoices with `sourceIds`. Nothing checks it against that document.

`update` replaces all of the lines when it is given any. The customer and the currency of a draft don't change: write another one.

## Tax, terms and currency

All three are of the invoice's own day:

- **Tax** is what [`Taxes`](../tax/README.md) works out by the company's tax codes. `isTaxInclusive` says whether the lines' amounts have the tax in them.
- **When it is due** is by its [payment terms](../payment-terms/README.md): those given, or the customer's. Without any, all of it is due on its own day.
- **`base`** is what it comes to in the company's own currency, at the [rate](../exchange-rates/README.md) that was captured. What is owed and the tax of each code are converted, and the net is what is left, so that they add up to the cent. It is for the ledger.

A draft shows the tax and due days of the day it was last changed. It has no tax (`None`) while a line has no tax code or no rate, and its `total` is then what the lines come to. Issuing refuses that:

| Code | Why |
| --- | --- |
| `invoicing.no-lines` | There is nothing on it. |
| `tax.no-code`, `tax.no-rate` | A line has no tax code, or its code had no rate on that day. Whatever is not taxed has a code that says so. |
| `core.no-exchange-rate` | No rate to the company's currency is known for that day. |
| `ledger.account-mapping-missing` and others | The [ledger](ledger.md) would not take it, if invoices are posted. |

New invoices can't be made out to an archived customer (`invoicing.customer-archived`). One that was merged into another is billed as the other.

## Credit notes

`CreditNotes` takes some or all of an issued invoice off again, never more than is left of it. `credited` on the invoice is what its credit notes come to. See [Credit notes](credit-notes.md).

## Printing

`InvoiceDocuments` gives what an invoice (`invoice`) or a credit note (`creditNote`) prints for its customer, as a [printed document](../core/documents.md): its lines, the tax of each code, the totals, and what is due when, each written in the company's locale or the one you ask for. Whoever may read it may print it.

An issued invoice prints the same each time, with the customer and the company as they were. Its address, logo and footer are the company's [brand](../core/documents.md#your-brand) as it is now: put the bank account to pay to in the footer. Credit notes are not taken off its total, as it says what was sent.

- **`notice`** says that it is a draft, or that it was voided. A draft has no number, and no tax while that is not known.
- **`base`** has the rate and the amounts in the company's own currency, when the invoice is in another.
- **A credit note** has the number of its invoice, and the reason.
- **"Tax invoice"** and the like are [labels](../core/documents.md#labels): a locale package gives `invoice.title`.

`InvoiceDocuments.layer` serves any provider of `Invoices` and `CreditNotes`.

```ts
import { Layer } from "effect";
import * as Document from "@thomasfosterau/effect-biz/Document";
import * as InvoiceDocuments from "@thomasfosterau/effect-biz/invoicing/InvoiceDocuments";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";

// It still needs the provider and the host's `CompanyRepository`.
export const layer = InvoiceDocuments.layer.pipe(
  Layer.provide([Document.layerUnbranded, Localisation.layerDefault]),
);

console.log(Layer.isLayer(layer)); // true
```

Over the web it is `POST /invoices/{id}/document` and `POST /credit-notes/{id}/document`, from `InvoiceDocumentGroup` with `documentHandlers`, and `InvoiceDocumentRpcs` with `layerDocuments`.

## In the ledger

`LedgerLink` posts what the customer owes, what was sold and the tax on it, once an invoice is issued, and takes it back when it is voided. `posting` says whether that has happened. See [Invoices in the ledger](ledger.md).

## For sales orders

`SalesLink` raises the invoices that sales orders ask for, once each, tells the orders their numbers, and credits returns. See [Invoices for sales orders](sales.md).

## What it does not do yet

It doesn't keep payments: what is left of an invoice, and how late it is, is in [receivables](../receivables/README.md).

`recordPaid` is how whatever keeps the payments says on which day an invoice was paid, or, with no day, that it is not, or no longer. `paidOn` is that day. It takes the `invoice:record-paid` action, which staff do not need: [`InvoicingLink.tellInvoices`](../orm/receivables.md#subscribers) says it for receivables. An invoice that its credit notes alone settled was never paid.

## Events

`invoicing.invoice.created`, `.updated`, `.issued`, `.credited`, `.paid`, `.unpaid`, `.voided`, `.archived` and `.restored`. They carry ids, and `issued` the number, the days and the amounts too. `paid` has the day it was paid (`on`). [Receivables](../receivables/README.md) make of them what customers owe. `InvoiceEvent.auditTrail` is their list for `AuditTrail.subscriber`.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./invoicing/Invoices` | The service, its `actions`, and the `make` and `Implementation` of a provider. |
| `./invoicing/Invoice` | The `Invoice` entity, its status, and the commands' inputs. |
| `./invoicing/CreditNotes`, `./invoicing/CreditNote`, `./invoicing/CreditNoteEvent` | [Credit notes](credit-notes.md): the service, the entity and its events. |
| `./invoicing/InvoiceDocuments`, `./invoicing/InvoiceDocument`, `./invoicing/CreditNoteDocument` | What they [print](#printing), and the service that gives it. |
| `./invoicing/Document` | Its lines, and who issued it. |
| `./invoicing/InvoiceEvent` | The domain events its commands record. |
| `./invoicing/LedgerLink` | Invoices, posted to the [ledger](ledger.md). |
| `./invoicing/SalesLink` | Invoices for what [sales orders](sales.md) ask for. |
| `./invoicing/InvoicePostings` | The port to a ledger, whose `layerNone` is for a host that posts nothing. |
| `./invoicing/HttpApi`, `./invoicing/Rpc` | The services over [JSON:API and RPC](../core/api.md). `./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer. |
