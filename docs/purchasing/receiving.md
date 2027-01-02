# Receipts and bills

`Receiving` keeps what arrived of an order and what the supplier billed, so that whoever pays knows what to pay for.

## What arrived

`receive` records a delivery: the order's lines, how much of each, and what was found of it.

| Outcome    | What it means                                                |
| ---------- | ------------------------------------------------------------ |
| `accepted` | It counts as received.                                       |
| `held`     | It waits for `inspect`, which accepts or rejects it.         |
| `rejected` | It goes back, with a reason. The supplier may send it again. |

A quantity is in the line's unit or the product's base unit: 18 nibs of an order in dozens are 1.5 dozen. Several deliveries add up.

`purchasing.order.return-requested` says what was rejected, for whoever sends it back. Goods that were accepted first go back on a [return](returns.md).

`confirmShipment` records what a supplier shipped [straight to a customer](orders.md#from-the-supplier-to-the-customer).

## Every reference counts once

A receipt and a bill each have the `reference` of whoever says so. One that was recorded before changes nothing, so it is safe to say it twice.

There are two ways to record them:

- **A command** refuses more than was ordered (`purchasing.more-than-ordered`).
- **A subscriber** made with `PurchasingSubscriber.recordReceipts` or `.recordBills` records what another module's event says happened, even when it is too much.

## Three-way match

`matchData` puts the order, the receipts and the bills side by side. For each line it has its `kind`, what was ordered, `received`, `held`, `rejected`, `returned` and `billed`, and `toBill`: what was accepted, has not [gone back](returns.md) and is not billed yet.

`recordBill` records a supplier's bill, or a credit note, which takes off what was billed and may name the [return](returns.md) it is for. A bill for more than was accepted and kept is recorded, sets `isOverBilled` and says so with `purchasing.order.over-billed`. This module pays nothing and holds no bill back: that is for [bills](../bills/README.md#matching), which tells the order what it approved.

`receivedNotBilled` reports the orders that something was accepted of and not billed, with what it comes to at the order's prices and its share of the freight. It is what the company owes and has no bill for.

## What was paid

An order's `paymentStatus` says how much of what it was billed so far was paid: `unpaid`, `partially-paid` or `paid`. It is `None` until a payment is heard of.

- **It is of the bills, not of the order.** An order that is half billed is `paid` once that bill is. `hasUnbilled` says whether more is to come.
- **It is of each bill as a whole.** Half of a bill for two orders leaves both `partially-paid`, as nobody says which of them it was for.
- **A bill that is voided** counts no longer.
- **An archived order** stays as it is.

`payments` has what was said of each bill. With `@thomasfosterau/effect-biz-orm`, [`PurchasingLink.recordPayments`](../orm/payables.md#subscribers) keeps both in step with payments to suppliers.

## Events

`purchasing.order.received` has what was found of each line, `.shipped` what went to a customer, `.billed` what a bill or credit note is for, `.over-billed` the lines that were billed too much, and `.payment-recorded` how much of a bill was paid.
