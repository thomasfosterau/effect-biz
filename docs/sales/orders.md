# Sales orders

An order is what a customer has agreed to buy. It starts as a draft, from scratch (`create`) or from an accepted [quotation](quotations.md) (`createFromQuotation`), whose lines keep the prices that were accepted.

## Lines

A line's `kind` says how it is fulfilled:

| Kind | How it is fulfilled |
| --- | --- |
| `goods` | It ships from stock. |
| `kit` | Its components ship from stock, each a part of the line. A kit counts once all of its parts have. |
| `dropship` | A supplier ships it to the customer (`isDropship` when it is added). |
| `service` | Staff say that it was done, with `deliver`. |

A line has `parts`: how much of what is to be reserved, picked, shipped and delivered, in the unit it is stocked in.

## Payment terms

An order's `paymentTerms` is the code of the [payment terms](../payment-terms/README.md) it is to be paid under. It is the customer's, from their profile, unless the order says otherwise, and an order from a quotation has the quotation's. Sales neither checks the code nor works out a due date: whoever raises the invoice asks `PaymentTerms.schedule`.

## Status

The status follows from what was done, and nothing sets it:

| Status          | When                                             |
| --------------- | ------------------------------------------------ |
| `draft`         | It is not confirmed.                             |
| `on-hold`       | It has a hold that is not released.              |
| `confirmed`     | Nothing was picked, shipped or done yet.         |
| `in-fulfilment` | Some of it was.                                  |
| `fulfilled`     | Every line was shipped, done or cancelled.       |
| `closed`        | Staff closed it. `reopen` undoes that.           |
| `cancelled`     | All of it was cancelled, with nothing fulfilled. |

`orderBook` lists the orders still to fulfil, each with its open lines.

## Confirming, credit and holds

`confirm` takes the customer's details as they are, and puts the order on hold when:

- the customer's profile is on credit hold, or the order would take them past their credit limit. What they owe is the host's `CreditExposure`, plus what is not yet invoiced of their other open orders, in the company's currency;
- a price is lower than staff may give (`pricing`), unless its quotation was approved.

Otherwise `sales.order.confirmed` tells the rest of the business what to reserve. An order that starts on hold says so with `sales.order.held`, and is confirmed to the others only once nothing holds it.

`placeHold` adds a hold by hand. `releaseHold` asks the `ApprovalGate` first. While an order is on hold nothing more may be reserved, picked, done or invoiced, but what has shipped is still recorded.

## Changing and cancelling

`amend` changes a confirmed order: its quantities, prices, added lines and how it ships. It records what changed, by whom and why, in `amendments`. A line whose price stays is not priced again, and added lines are at today's prices. An order that comes to more is checked for credit again.

`cancel` cancels some quantities, or whatever is left. Neither goes below what was done:

- `sales.already-fulfilled`: that much was shipped or delivered;
- `sales.credit-first`: that much is invoiced, so record the [credit](invoicing.md#credits) first;
- `sales.line-invoiced`: the price of a line that is invoiced stays.

## Fulfilment

Sales does not know who keeps the stock. Tell it what was reserved, picked, shipped or delivered in one of two ways:

- [`SalesSubscriber.recordFulfilment`](../orm/sales.md#subscribers) makes a subscriber of another module's events. Each event counts once.
- `SalesOrders.recordFulfilment` does the same as a command.

Several shipments can follow one order. `shouldShipComplete` asks for all of it at once; it is for whoever ships to follow. A customer's profile can set it for all of their orders.

More than was ordered is refused (`sales.more-than-ordered`). `fulfilled` says when the last of an order was, which stays if more is ordered after.

## From another system

`carryOver` brings in an order that another system had, confirmed already, with how much of each line was `fulfilled` and `invoiced` there. [Files of them](../imports/README.md#stock-and-open-orders) use it.

- Its prices stay as they were agreed, and neither credit nor a low price holds it.
- It is dated by the day it was ordered on there (`orderedOn`), in the [reports](reports.md) too.
- It gets a number of its own, and its `formerNumber` is the one that it had. `find` takes either.
- Only the rest is reserved, shipped and invoiced. It records `sales.order.carried-over` alone, so nobody is told of what happened before.
- One that is invoiced by milestones can't be brought in (`sales.milestones-not-carried`).

It takes `sales-order:carry-over`, which passes by every check of a new order. Give it only for a move.

## Printing

`SalesDocuments.order` gives the confirmation of an order, as [for a quotation](quotations.md#printing), with the customer's own reference. Its `revision` is 1, and one more for each amendment, and a line says what of it was cancelled. Its `notice` says that it is a draft, or was cancelled. It does not say that the order is on hold, so look at the order before you send one.

## Events

| Event | Who acts on it |
| --- | --- |
| `sales.order.confirmed`, `.released` | Whoever ships: it has the lines and their parts, the warehouse and the wishes. |
| `sales.order.carried-over` | Whoever ships: an order from another system, with what is left of it. |
| `sales.order.dropship-requested` | Purchasing: the lines a supplier is to ship. |
| `sales.order.held` | Whoever ships, to stop. |
| `sales.order.amended`, `.cancelled` | Whoever ships, to reserve more or less. |
| `sales.order.progressed`, `.fulfilled` | Whoever tells the customer. |
| `sales.order.invoice-requested` and the rest of [invoicing](invoicing.md#events) | Finance. |
| `sales.order.repointed` | Whoever keeps an order's customer: a merge of parties moved it to another. |
| `sales.order.created`, `.updated`, `.closed`, `.reopened`, `.payment-recorded`, `.archived`, `.restored` | Whoever wants to know. |

An event has no name or address: it carries ids, and its subscriber reads the order.

## What the host runs

Give these subscribers to the host's `Dispatcher`:

- [`SalesSubscriber.requestInvoices`](../orm/sales.md#subscribers) asks for invoices as orders go on ([invoicing](invoicing.md)).
- `SalesSubscriber.repointMerged` names the survivor on the documents of parties that were merged. The names and addresses on them stay.
- `SalesSubscriber.refreshProducts` writes a product's new name and SKU on drafts. What was sent or confirmed keeps its words.
- `SalesReports.projectBookings` keeps up the [report of what was ordered](reports.md).
- Whatever you make with `recordFulfilment` and `recordReceipts`.
