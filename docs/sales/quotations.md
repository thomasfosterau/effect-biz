# Quotations

A quotation says what a customer is offered, at which prices and until when. The [module's example](README.md#example) takes one from draft to order.

## Lines and prices

A line sells a variant from the catalogue, or something it does not have, which staff describe and price (`description` and `unitPrice`). A document has up to 500.

[Pricing](../catalogue/pricing.md) prices the variants for the customer, on the document's day (`pricedOn`) and in its currency. Changing a line prices every line again as of that same day, since breaks and discounts can depend on all of them. `reprice` moves the day to today.

- **A price set by hand** needs a reason, and the `override-price` action beside the command's own. It stays when the rest is priced again, until it is unset.
- **A discount on the whole document** is a percentage or an amount, with a reason. It also needs `override-price`, and is shared over the lines so that they add up to the total.
- **A low price** needs approval: one further below the listed price than `SalesSettings.largestDiscount`, or one of a variant that no list prices. `line.approval` shows it, and `send` asks the `ApprovalGate`. While that answers `"pending"`, `send` is refused with `sales.approval-pending`; call it again once the approval is given.
- **Tax** is an estimate, for show, by [the company's tax codes](../tax/README.md#quotations-and-orders) or the host's own. Lines carry their `taxCategory`, and the invoice's tax is worked out by whoever raises it.

`totals` has the amounts in the document's currency, and in the company's own at the day's exchange rate.

## From draft to order

| Status                | What can be done                                                   |
| --------------------- | ------------------------------------------------------------------ |
| `draft`               | `update`, `addLine`, `updateLine`, `removeLine`, `reprice`, `send` |
| `sent`                | `accept`, `decline`, `revise`                                      |
| `accepted`            | `SalesOrders.createFromQuotation`, once                            |
| `declined`, `expired` | `revise`                                                           |

Anything else is an `InvalidTransition`.

`send` takes the customer's names and addresses as they are that day, and the document keeps them. A quotation holds through the end of its last day (`validUntil`) in the company's time zone; after that `accept` is refused with `sales.quotation-expired`. `expireDue` marks those that have passed: call it from a daily job. Running it twice does no harm.

`revise` makes a draft of the same number with the next `revision`. What the customer was sent before stays in `revisions`.

## Events

`sales.quotation.created`, `.updated`, `.sent`, `.accepted`, `.declined`, `.expired`, `.revised`, `.converted`, `.archived` and `.restored`. Each carries ids: the quotation, its number and revision, the company, the customer and the CRM's `opportunityId`, if it has one.
