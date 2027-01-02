# Customers' payments in the general ledger

`receivables/LedgerLink` posts what customers paid to the company's [general ledger](../ledger/README.md), and what the exchange rate did between an invoice and its payment. Invoices and credit notes are posted by [invoicing](../invoicing/ledger.md).

```ts
import { Array, Effect } from "effect";
import * as InvoiceLedgerLink from "@thomasfosterau/effect-biz/invoicing/LedgerLink";
import * as ExchangeAccounts from "@thomasfosterau/effect-biz/ledger/ExchangeAccounts";
import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
import * as LedgerLink from "@thomasfosterau/effect-biz/receivables/LedgerLink";

// Beside your other subscribers, in the host's `Dispatcher`.
export const subscribers = [InvoiceLedgerLink.postInvoices, LedgerLink.postPayments];

// No period closes while something is still to be posted in it.
export const waiting = WaitingPostings.layer([InvoiceLedgerLink.poster, LedgerLink.poster]);

// `AccountMappings.readiness` then says which accounts are missing.
export const needs = PostingNeeds.layer(
  Array.flatten([InvoiceLedgerLink.needs, LedgerLink.needs, ExchangeAccounts.needs]),
);

console.log(subscribers.every(Effect.isEffect)); // true
```

## What is posted

| What happens | Debit | Credit |
| --- | --- | --- |
| A customer pays | `receivables.bank` | `invoicing.receivable` |
| A customer is paid back | `invoicing.receivable` | `receivables.bank` |
| An allocation gains by the rate | `invoicing.receivable` | `exchange.gain` |
| An allocation loses by the rate | `exchange.loss` | `invoicing.receivable` |
| A credit of one category settles what is owed in another | the credit's `invoicing.receivable` | the invoice's `invoicing.receivable` |

Each is posted on its own day, and taken back on the day it is voided or undone.

- **The receivable account comes to what is open.** It holds what every open receivable has left in the company's base currency, credits taken off. Nothing but these and invoicing may post to it: make it a control account.
- **Where the money is** may depend on how it moved: give a rule for `receivables.bank` a `paymentMethod`, such as `cash` for the till, and one without for the rest.
- **The receivable account is looked up as an invoice's is**, with the `documentType` `Invoice`, so that both reach one account.
- **A customer may have a receivable account of their own**: give a rule for `invoicing.receivable` a `partyCategory`, the `accountCategory` of their [profile](../party/parties.md). An invoice, a credit note and a payment each keep the category that the customer had when it was made, so a profile that changes moves nothing that is posted. An allocation between a credit of one category and an invoice of another moves the amount from the one account to the other, on its own day.
- **Exchange gains and losses** may go to one account. A company that has only its own currency needs neither. Revaluing what is still open at the end of a period is not built yet.

The subscriber posts as the system principal `receivables.post-payments`, which your policies let do `account-mapping:read` and `journal:record`. A payment is recorded whether or not its accounts are mapped, as the money has moved: one with no account for it waits among the outbox's dead letters, and is posted once the account is mapped and the event [delivered again](../core/events.md#what-was-not-handled).
