# What of a sales order was paid

`@thomasfosterau/effect-biz/receivables/SalesLink` has each [sales order](../sales/orders.md) say how much of it was paid, from its [invoices](../invoicing/sales.md) and what is set against them. It works with any provider of the modules. A host without sales need not load it.

## Setting it up

```ts
import { Effect } from "effect";
import * as SalesLink from "@thomasfosterau/effect-biz/receivables/SalesLink";

// Beside your other subscribers, in the host's `Dispatcher`.
export const subscribers = Effect.all([SalesLink.reportPayments]);

console.log(SalesLink.NAME); // receivables.sales
```

It runs as the system principal `SalesLink.NAME`. Permit it:

- `sales-order:read` and `sales-order:record-payment`;
- `invoice:read`, `invoice:list` and `credit-note:list`;
- `receivable:read`, `receivable:list` and `allocation:list`.

It needs the subscribers that it hears of payments through: [`InvoicingLink.followInvoices` and `InvoicingLink.tellInvoices`](../orm/receivables.md#subscribers), and [`invoicing/SalesLink`](../invoicing/sales.md), which tells the order what was invoiced.

## What an order says

`paymentStatus` is nothing until the order has an issued invoice. Then it is:

| Status | When |
| --- | --- |
| `unpaid` | Nothing was paid. |
| `partially-paid` | Some was paid: part of an invoice, or one of several. Or all that was invoiced is paid, and there is more of the order to invoice. |
| `paid` | All of the order was invoiced, and nothing of that is owed. |

- **A credit note is not a payment.** What it takes off is no longer owed, so an order is `paid` once the rest is. One that credit notes alone settled stays `unpaid`.
- **What came back** is not waited for, whether it was invoiced or not.
- **It can go back**, as when a payment bounces, or the order is changed to include more.
- **An order's invoices** are those with a line whose `source` it is. What staff bill for it by hand counts too, but the order waits for the rest until it is told of that invoice with `recordInvoiced`.
- **An invoice for several orders** counts for each of them, as no payment says which it is for.

It is for show: nothing in sales depends on it. Each change is a `sales.order.payment-recorded`.
