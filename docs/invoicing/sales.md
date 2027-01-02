# Invoices for sales orders

`@thomasfosterau/effect-biz/invoicing/SalesLink` raises the [invoices](README.md) that [sales orders](../sales/invoicing.md) ask for, tells each order what came of them, and [credits](credit-notes.md) what is [sent back](../sales/returns.md). It works with any provider of either module. A host without sales need not load it.

## Setting it up

```ts
import { Effect } from "effect";
import * as SalesLink from "@thomasfosterau/effect-biz/invoicing/SalesLink";

// Beside your other subscribers, in the host's `Dispatcher`.
export const subscribers = Effect.all([
  SalesLink.raiseInvoices,
  SalesLink.issueInvoices, // leave it out to have staff look at each draft, and issue it
  SalesLink.reportInvoices,
  SalesLink.creditReturns,
  SalesLink.issueCreditNotes, // leave it out for the same reason
]);

console.log(SalesLink.NAME); // invoicing.sales
```

They run as the system principal `SalesLink.NAME`. Permit it:

- `sales-order:read`, `sales-invoicing:record` and `sales-invoicing:request`;
- `party:read`;
- `invoice:create`, `invoice:raise`, `invoice:read`, `invoice:list` and `invoice:archive`, and `invoice:issue` for `issueInvoices`;
- for returns, `sales-return:read`, `sales-return:list`, `credit-note:create`, `credit-note:raise`, `credit-note:read` and `credit-note:list`, and `credit-note:issue` for `issueCreditNotes`.

Something has to ask for the invoices: [`SalesSubscriber.requestInvoices`](../orm/sales.md#subscribers), or staff.

## What it does

| When | What happens |
| --- | --- |
| An order asks for an invoice | One is drafted to whoever pays for the order, in its currency, on its payment terms and with its customer's reference. Each line has the order's words, amount and `dimensions`, and the order's line as its `source`. |
| It is drafted | `issueInvoices` issues it, for the day it is then. |
| It is issued | The order's request is `invoiced`, with the invoice's number. |
| The request is withdrawn first | The draft is archived. |
| Its draft is archived | The request is withdrawn, and the order may ask again. |
| It is voided | The order has a credit, by the invoice's id, for what of it was not credited yet. The same may be invoiced again. |

An invoice that can't be issued, as when a line has no tax code, stays a draft. Put that right and issue it.

An invoice is issued on its own, after the event of its draft. If sales withdraws the request at the same moment, the order refuses the number, and the event is left with the [outbox's](../core/events.md) failures for staff: void the invoice.

## Returns

Once a return is completed, `creditReturns` drafts a credit note for what came back of it and was invoiced, and `issueCreditNotes` issues it.

- **Each of the order's issued invoices** that billed the goods has a credit note of its own, the oldest first, until all of the return is credited. None is credited for more than is left of it.
- **The restocking fee** is taken off the lines that were restocked, so the customer still owes that much of the invoice.
- **Goods that came back before they were billed** are credited once their invoice is issued.
- **The order is told nothing**: it counted the return itself.

When the order waits for no invoice and its own don't cover the return, as when staff billed it without a `source`, nothing is credited. The event fails (`invoicing.no-invoice-to-credit`) and is left with the [outbox's](../core/events.md) failures: write the credit note by hand.

A credit note that you void or archive is not raised again.

## Once for each request

The invoice has the request as its `requestKey`, and no two invoices have the same (`invoicing.already-raised`), so a request that is delivered twice is invoiced once. Find the invoice by it with `requestKeys`.

An invoice that is archived or voided keeps its key. A draft with one can't be restored (`invoicing.request-closed`), as the order may have asked again.

Your own code can use a `requestKey` for what it bills too: any text that names the one thing billed. Giving one takes `invoice:raise` as well as `invoice:create`, so that not everybody who writes invoices can answer for an order.

## What it does not do yet

Telling the order of a credit note that staff write (`recordCredited`) is still yours to do, as the order may then ask for the same to be invoiced again.

How much of an order was paid is told by [receivables](../receivables/sales.md).
