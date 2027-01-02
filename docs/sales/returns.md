# Returns

A return is goods from one order coming back. Each line has a reason (a code, such as `damaged`) and a disposition: what is to come of it.

| Disposition | What happens                                                                      |
| ----------- | --------------------------------------------------------------------------------- |
| `restock`   | It goes back in stock. It is credited, less the restocking fee.                   |
| `scrap`     | It is thrown away. It is credited in full.                                        |
| `repair`    | It is mended and sent back. Nothing is credited, and the order counts it as kept. |
| `replace`   | Another is sent, for nothing.                                                     |

## Steps

1. `request` names an order and what of it comes back. Only goods that shipped, and are not back or on their way, can (`sales.not-returnable`).
2. `approve` asks the `ApprovalGate`, and then `sales.return.approved` tells the warehouse what to expect. `reject` ends it instead, unless some of it came already.
3. `receive` records what came, at once or in parts. A line's first receipt may change its disposition, once somebody has looked at the goods. `isLast` says that nothing more is coming. [`SalesSubscriber.recordReceipts`](../orm/sales.md#subscribers) does this from another module's events. `sales.return.received` tells inventory what to put back or write off, down to a kit's components.
4. `complete` settles it:
   - What was invoiced of the goods is credited: `sales.return.credit-requested` has the amount for each line, the fee and the total. What was never invoiced is not credited, and is no longer invoiced.
   - What is to be replaced becomes a draft order that costs nothing (`replacementOrderId`), for staff to confirm.

The fee is `SalesSettings.restockingFee`, or the one given to `complete`. [`invoicing/SalesLink`](../invoicing/sales.md#returns) raises the credit notes, with this package's own invoices. When finance has raised them, there is nothing more to record: the order already counts what came back.

## Events

`sales.return.requested`, `.approved`, `.rejected`, `.received`, `.credit-requested` and `.completed`.
