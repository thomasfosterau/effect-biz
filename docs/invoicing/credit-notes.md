# Credit notes

A credit note takes some or all of an [invoice](README.md) off again, with its tax: for goods that came back, a price that was wrong, or work that was not done. `CreditNotes` drafts, issues and voids them.

## Example

```ts
import { Effect } from "effect";
import * as CreditNotes from "@thomasfosterau/effect-biz/invoicing/CreditNotes";
import type * as Document from "@thomasfosterau/effect-biz/invoicing/Document";
import type * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import type * as Quantity from "@thomasfosterau/effect-biz/Quantity";

// Credits what came back of one line of an invoice.
export const creditReturn = Effect.fnUntraced(function* (
  invoiceId: Invoice.InvoiceId,
  lineId: Document.LineId,
  quantity: Quantity.Quantity,
) {
  const creditNotes = yield* CreditNotes.CreditNotes;
  const { id } = yield* creditNotes.create({
    invoiceId,
    lines: [{ lineId, quantity }],
    reason: "Came back broken",
  });
  return yield* creditNotes.issue(id);
});

console.log(CreditNotes.actions.action("issue")); // credit-note:issue
```

Given no `lines`, `create` credits all that is left of the invoice.

Whoever writes a credit note needs `credit-note:create`, and `invoice:read` on its invoice.

## Its life

It is an invoice's: a `draft` until it is `issued`, which may then be `voided`. Issuing takes the next number of the company's `NumberSequence` for `CreditNote.documentType`, without gaps.

Only an issued credit note counts. The invoice's `credited` is what those it has come to, with the tax. A draft holds nothing back: when two drafts are for the same goods, the second can't be issued.

An invoice with an issued credit note can't be voided (`invoicing.credited`). Void the credit note first, and the customer owes that amount again.

## What is credited

Each line names a line of the invoice (`lineId`), at most once, and how much of it:

| Given        | What is credited                                                      |
| ------------ | --------------------------------------------------------------------- |
| A `quantity` | That part of what the line came to                                    |
| An `amount`  | The amount, with the tax or without, as the invoice's own amounts are |
| Both         | The amount, and the quantity counts as credited                       |
| Neither      | All that is left of the line                                          |

Credit notes never come to more than their invoice. These are refused:

| Code | Why |
| --- | --- |
| `invoicing.over-credited` | It is for more than is left of a line, by its amount or its quantity. |
| `invoicing.fully-credited` | Nothing is left of the invoice, and no lines were given. |
| `invoicing.credit-before-invoice` | Its day is before the invoice's. |
| `invoicing.no-lines` | There is nothing on it. |

## Tax and currency

A credit note has the tax rates and the exchange rate of its invoice, whatever they are by now. Crediting is no new sale.

Its amounts are worked out from all that is credited so far, and not by themselves, so that cents don't add up to a difference: credit an invoice in any number of parts, and together they come to exactly its net, tax and total, in both currencies. [`tax/Crediting`](../tax/README.md#crediting-a-document) is the arithmetic.

## In the ledger

`LedgerLink` posts a credit note as it posts an invoice, the other way round. See [Invoices in the ledger](ledger.md).

## What it does not do yet

A credit note takes an amount off what the customer owes, and pays nothing back. It is always for an invoice: there is no credit without one. [Sales](../sales/invoicing.md) is not told of it by itself: call `recordCredited`.

[Returns](sales.md#returns) of sales orders are credited by `SalesLink`.

## Events

`invoicing.credit-note.created`, `.updated`, `.issued`, `.voided`, `.archived` and `.restored`, which `CreditNoteEvent.auditTrail` lists. They name the invoice too. The invoice has `invoicing.invoice.credited`, with what its credit notes now come to, whenever that changes.
