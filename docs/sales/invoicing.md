# Invoicing

Sales decides what of an order may be invoiced, and when. It raises no invoice: it asks finance to, and records the answer.

## When

Each order has a policy (`invoicing`), from the customer's profile unless it is given:

| Policy | What may be invoiced |
| --- | --- |
| `on-shipment` (the default) | What was shipped, and the services that were done. |
| `on-delivery` | What was delivered. |
| `on-order` | All of it once confirmed. |
| `milestone` | A share of the price each time a milestone is reached, by its weight. The last takes what is left, so no cent is lost. |
| `manual` | Whatever is asked for with `request`, up to what was ordered. |

`invoiceable` answers what may be now and was not asked for. [`SalesSubscriber.requestInvoices`](../orm/sales.md#subscribers) asks for it as orders are confirmed, shipped and changed, except under `manual`. `request` does so by hand, for all of it or for some quantities. `completeMilestone` says a milestone was reached.

Nothing is asked for while an order is on hold.

## What finance does

1. `sales.order.invoice-requested` names the request and what to invoice of each line: quantity, amount, unit and tax category. It says whether the amounts include tax.
2. Finance raises the invoice and calls `recordInvoiced` with its reference, or `withdraw` when there will be none, and what was asked for may be again.
3. `SalesOrders.recordPayment` records how much of the order was paid. It is for show: nothing in sales depends on it.

With this package's own invoices, [`invoicing/SalesLink`](../invoicing/sales.md) does the second step, and [`receivables/SalesLink`](../receivables/sales.md) the third.

`recordInvoiced` may be said twice, and so may `recordCredited`.

## Credits

`recordCredited` records a credit note against an order, by its reference. No more can be credited than was invoiced (`sales.credit-too-large`). What was credited may be invoiced again, unless the order was changed or cancelled too. To take back part of an order that was invoiced, credit it and then `amend` or `cancel`.

What a customer sends back is credited through its [return](returns.md) instead.

## Events

`sales.order.milestone-reached`, `.invoice-requested`, `.invoiced`, `.invoice-withdrawn` and `.credited`.
