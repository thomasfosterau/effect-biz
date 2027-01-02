# Purchase orders

An order is what the company agrees to buy of one supplier. The [module's example](README.md#example) takes one from a requisition to its receipt.

## Lines and prices

A variant without a price is bought on the [supplier's terms](../catalogue/suppliers.md): in their unit, at least their smallest quantity, in their multiples, at their price for that much. Asking for 30 nibs of a supplier who sells dozens orders 3 dozen. A line may have a price of its own instead, a discount and freight.

Amounts are before tax. Whoever records the bill works out the tax.

A line can have `dimensions`, such as its cost centre or its project, which the lines of [its bills](../bills/README.md#for-an-order) have too. An amendment can change them, for the bills that are entered after it. Nothing here checks them.

A line's `kind` says how it arrives:

| Kind       | How it arrives                                                         |
| ---------- | ---------------------------------------------------------------------- |
| `goods`    | In the warehouse.                                                      |
| `dropship` | The supplier ships it to the customer.                                 |
| `direct`   | On the order itself: work that was done, or what is not kept in stock. |

## Payment terms

An order's `paymentTerms` is the code of the [payment terms](../payment-terms/README.md) it is to be paid under. It is the supplier's, from their profile, unless the order says otherwise. Purchasing neither checks the code nor works out a due date: whoever records the bill asks `PaymentTerms.schedule`.

## Status

The status follows from what happened, and nothing sets it:

| Status               | When                                            |
| -------------------- | ----------------------------------------------- |
| `draft`              | It can still change.                            |
| `submitted`          | It waits for approval.                          |
| `approved`           | It may be sent.                                 |
| `sent`               | Nothing has arrived.                            |
| `partially-received` | Some of it has, or is held for inspection.      |
| `received`           | All that is still ordered was accepted.         |
| `closed`             | Staff closed it. `reopen` undoes that.          |
| `cancelled`          | All of it was cancelled, with nothing received. |

## Approving and sending

`submit` asks for approval as a [requisition](requisitions.md#approval) does, by the policy for `PurchaseOrder.ENTITY`. It refuses an order that is smaller than the supplier takes (`purchasing.below-minimum-order`), and goods without a destination (`purchasing.no-destination`). An order that is rejected is a draft again, and its `rejected` says when.

`send` keeps the supplier's details as they are that day, and records `purchasing.order.sent`. The host sends the order on that event.

## Printing

`PurchaseOrderDocuments.get` gives what an order prints for its supplier, as a [printed document](../core/documents.md): its lines and totals, who it is from and for, and where it goes, each amount and day written in the company's locale or the one you ask for. Whoever may read the order may print it. What is the company's own business, such as the approval, the cost centre and the sales order, is not on it.

Its `notice` says that it is a draft, until it is sent, or that it was cancelled. Its `revision` is 1 as it was first sent, and one more for each amendment. An amendment that waits for approval is not on it.

`PurchaseOrderDocuments.layer` serves any provider of `PurchaseOrders`. It asks the host where a warehouse or a project is (`DeliveryPlaces`). With inventory that is `PurchasingLink.layerDeliveryPlaces`; `layerNoPlaces` knows none.

```ts
import { Layer } from "effect";
import * as Document from "@thomasfosterau/effect-biz/Document";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as PurchaseOrderDocuments from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderDocuments";

// It still needs `PurchaseOrders` and the host's `CompanyRepository`.
export const layer = PurchaseOrderDocuments.layer.pipe(
  Layer.provide([
    Document.layerUnbranded,
    Localisation.layerDefault,
    PurchaseOrderDocuments.layerNoPlaces,
  ]),
);

console.log(Layer.isLayer(layer)); // true
```

## Changing and cancelling

`amend` changes an order that was sent, and records what changed, by whom and why, in `amendments`. When it comes to more than was approved, it waits as the order's `proposal` until that is approved too. Until then the order stays as it was sent, and `revise` drops the proposal.

`cancel` cancels some quantities, or whatever has not arrived. Neither goes below what arrived (`purchasing.already-received`).

An order can be closed once all of it is received. Cancel the rest first of one that the supplier will not complete.

## From another system

`carryOver` brings in an order that another system had sent, with how much of each line was `received` and `billed` there. [Files of them](../imports/README.md#stock-and-open-orders) use it.

- It is sent already, as of the day it was ordered on there (`orderedOn`), and nobody is asked to approve it.
- It gets a number of its own, and its `formerNumber` is the one that it had. `find` takes either.
- Only the rest is expected, and only the rest can be billed: [matching](../bills/README.md#matching) counts what was billed before. A line's `freight` is what the supplier is still to charge.
- It records `purchasing.order.carried-over` alone, so no stock moves and no bill is raised for what happened before. Its `paymentStatus` is of the bills that are recorded here.

It takes `purchase-order:carry-over`, which passes by approval. Give it only for a move.

## From the supplier to the customer

A sales order's `dropship` lines are bought here, with two subscribers of the provider's `DropshipSubscriber` ([how to run them](../orm/purchasing.md#subscribers)):

1. `requestDropships` drafts a requisition when the sales order is confirmed, for the best supplier and the customer's address.
2. Staff submit it and order it as any other. What is ordered must be exactly what was sold (`purchasing.not-sold-exactly`).
3. `Receiving.confirmShipment` records that the supplier shipped it.
4. `shipDropships` tells the sales order, whose line is then shipped.

A change to the sales order after step 1 does not change what is bought. Staff take it to the supplier.

## Events

| Event | Who acts on it |
| --- | --- |
| `purchasing.order.sent`, `.amended`, `.cancelled` | Whoever tells the supplier, and whoever expects the goods. |
| `purchasing.order.carried-over` | Whoever expects the goods: an order from another system, with what had arrived. |
| `purchasing.order.received`, `.shipped`, `.return-requested`, `.billed`, `.over-billed` | Stock and finance: see [receipts and bills](receiving.md#events). |
| `purchasing.order.created`, `.updated`, `.submitted`, `.approved`, `.rejected`, `.closed`, `.reopened`, `.archived`, `.restored` | Whoever wants to know. |

An event has no name or address: it carries ids, and its subscriber reads the order.
