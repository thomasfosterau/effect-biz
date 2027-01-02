# Invoices in the ledger

`@thomasfosterau/effect-biz/invoicing/LedgerLink` posts each [invoice](README.md) and [credit note](credit-notes.md) that is issued to the [general ledger](../ledger/README.md), and takes it back when it is voided. It works with any provider of either.

## Setting it up

```ts
import * as Array from "effect/Array";
import * as Layer from "effect/Layer";
import * as LedgerLink from "@thomasfosterau/effect-biz/invoicing/LedgerLink";
import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
import * as TaxAccounts from "@thomasfosterau/effect-biz/tax/TaxAccounts";

// Beside your other subscribers, in the host's `Dispatcher`.
export const subscribers = [LedgerLink.postInvoices];

// Beneath the ledger: what needs an account, and what keeps a period from closing.
export const ports = Layer.merge(
  PostingNeeds.layer(Array.appendAll(LedgerLink.needs, TaxAccounts.needs)),
  WaitingPostings.layer([LedgerLink.poster]),
);

// Beneath the provider of invoices, over the ledger and the outbox.
export const postings = LedgerLink.layerPostings;

console.log(LedgerLink.NAME); // invoicing.post-invoices
```

1. **Let it post.** It runs as the system principal `LedgerLink.NAME`, which needs `invoice:read`, `credit-note:read`, `account-mapping:read`, `ledger-account:read`, `journal:list` and `journal:record`.
2. **Map its accounts**, in each company, with [`AccountMappings.set`](../ledger/README.md#which-accounts-modules-post-to-ledgeraccountmappings). `readiness({ module: "invoicing" })` says what is still missing, and `readiness({ module: "tax" })` what tax needs.

A host that posts no invoices provides `InvoicePostings.layerNone` in place of `layerPostings`, and needs none of the rest.

## What it posts

One journal for each invoice, on the invoice's own day, in the company's own currency:

| Purpose                | Side   | What                                 |
| ---------------------- | ------ | ------------------------------------ |
| `invoicing.receivable` | Debit  | What the customer owes, with the tax |
| `invoicing.revenue`    | Credit | Each line, before tax                |
| `tax.collected`        | Credit | The tax of each code                 |

What goes to one account is one line, or one for each set of `dimensions` that the invoice's lines have. Only `invoicing.revenue` has them: what is owed, and the tax, are of the invoice as a whole. The amounts are the invoice's `base`, and so agree with it to the cent. One in another currency has what each line was in that currency too, and the rate.

A rule for `invoicing.receivable` or `invoicing.revenue` may depend on the `accountCategory` of the customer's [profile](../party/parties.md#trading-terms-profiles) (`partyCategory`), so that related companies, say, are owed on an account of their own. The invoice keeps the one it was issued with, and its credit notes have the same. A rule for `invoicing.revenue` may also depend on the line's `accountCategory` (`productCategory`), and one for `tax.collected` on the tax code. A rule for any of them may depend on the kind of document, `Invoice` or `CreditNote`: returns may have an account of their own.

A credit note's journal is the other way round, to the same purposes, on its own day. Once all of an invoice is credited, nothing is left of it in the receivable and tax accounts.

Voiding either posts the opposite, on the day it is taken back on. One that comes to nothing has no journal.

Make the receivable account a control account, so that nobody posts to it by hand.

## Before it is issued

Issuing asks the ledger first, for a credit note too. An invoice with no account for something on it is refused (`ledger.account-mapping-missing`), and so is one whose account is archived, is a group or is gone. It takes no number. When the ledger can't be asked, nothing is issued (`Unavailable`).

## Whether it is posted

Posting happens after issuing, and may fail on its own. `posting` says how far an invoice is, to whoever may read the invoice. `CreditNotes.posting` says it of a credit note:

```ts
import { Effect, Option } from "effect";
import type * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";

export const describe = Effect.fnUntraced(function* (id: Invoice.InvoiceId) {
  const { status, error } = yield* Invoices.Invoices.use(({ posting }) => posting(id));
  return Option.match(error, {
    onNone: () => status,
    onSome: ({ message }) => `${status}: ${message}`,
  });
});
```

| Status    | What it means                                                                     |
| --------- | --------------------------------------------------------------------------------- |
| `none`    | There is nothing to post: it is a draft, it comes to nothing, or nobody posts it. |
| `waiting` | It is still to be posted, or to be taken back.                                    |
| `posted`  | The ledger has it. `journalIds` are its journal, and the one that took it back.   |
| `refused` | The ledger would not take it, and it was given up on. `error` says why.           |

Put right what was wrong, and [send it again](../ledger/README.md#when-a-posting-does-not-arrive). No period closes while one of its invoices waits.
