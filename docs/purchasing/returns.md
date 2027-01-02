# Returns to suppliers

`PurchaseReturns` sends back goods that were accepted: which lines of an order, how much of each, why, and whether the supplier is to credit them or send the same again.

What is rejected as it arrives, or by an inspection, was never accepted. It is no return: see [what arrived](receiving.md#what-arrived).

```ts
import { Effect } from "effect";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import type * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseReturns from "@thomasfosterau/effect-biz/purchasing/PurchaseReturns";

const three = new Quantity.Quantity({
  amount: Decimal.make("3"),
  unit: Quantity.UnitCode.make("EA"),
});

export const sendBack = Effect.fn("sendBack")(function* (
  orderId: PurchaseOrder.PurchaseOrderId,
  lineId: PurchaseOrder.LineId,
) {
  const returns = yield* PurchaseReturns.PurchaseReturns;
  const draft = yield* returns.create({
    orderId,
    lines: [{ lineId, quantity: three, reason: "broken" }],
    supplierReference: "RMA 7",
  });
  // The goods are on the truck.
  const { credit } = yield* returns.send(draft.id);
  return credit; // what the supplier's credit note is to come to, before tax
});

console.log(Effect.isEffect(sendBack)); // true
```

| Status      | What can be done                              |
| ----------- | --------------------------------------------- |
| `draft`     | `update`, `send`, `cancel`                    |
| `sent`      | Nothing more: the supplier's credit is due.   |
| `credited`  | Nothing more: all that went back is credited. |
| `cancelled` | Nothing more.                                 |

A draft changes nothing of the order or the stock, and sets nothing aside. Two drafts may ask for the same goods: the second is refused when it is sent.

## The order

A return needs an order that was sent to the supplier, closed ones included, and takes back no more than was accepted and is still here (`purchasing.more-than-accepted`). Once it is sent:

- The line's `returned` goes up, and the order's `returns` says by which return. `received` and the order's status stay as they were.
- What may still be billed (`toBill` in [the match data](receiving.md#three-way-match)) goes down. A [supplier bill](../bills/README.md#matching) for goods that went back no longer matches.
- An order that was already billed is `isOverBilled` until the supplier's credit note is recorded.
- As much as went back may be received again, as a replacement.

`resolution` is `credit` unless given. A return's `credit` is what the goods cost on the order, without freight or tax, and nothing for a `replacement`.

## The supplier's credit note

Enter it as a [credit note](../bills/README.md#matching) that names the return in its `returnId`. It is matched to what went back, and approved at once when it is for no more, at no less than the order's price. Without the bills module, `Receiving.recordBill` takes the `returnId` of a `credit`.

The return's `credits` say which credit notes it has. It is `credited` once they have as much of every line as went back, whatever they come to, and `sent` again when one is voided. Goods that were received, billed, sent back and credited leave nothing received and not billed.

A return for a `replacement` stays `sent`: it has no credit note, and what comes instead is received on the order.

## The goods

Sending a return asks the `ReturnedGoods` port to take its goods out of stock, in the same transaction. If they are not there the return is not sent, and stays a draft. A line may name the `locationId` to take them from and the `lot` or serial number, which goods that are told apart need. The goods leave from the order's own warehouse unless the return names another.

With [inventory](../inventory/links.md#purchasing), `PurchasingLink.layerReturnedGoods` answers the port. Without stock to keep, give `ReturnedGoods.layerUntracked`.

Lines that a supplier shipped to a customer, or that are not goods, may go back too. They move no stock.

## Events

`purchasing.return.created`, `.updated`, `.sent` and `.cancelled` have ids, quantities, amounts and reasons. `.credited` and `.credit-voided` say which credit note, and whether all of the return is credited now. They are in the order's audit trail too. Notes and the supplier's reference are on the return alone.
