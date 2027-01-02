# Quotations

A quotation says what a customer is offered, at which prices and until when. The [module's example](README.md#example) takes one from draft to order.

## Lines and prices

A line sells a variant from the catalogue, or something it does not have, which staff describe and price (`description` and `unitPrice`). A document has up to 500.

[Pricing](../catalogue/pricing.md) prices the variants for the customer, on the document's day (`pricedOn`) and in its currency. Changing a line prices every line again as of that same day, since breaks and discounts can depend on all of them. `reprice` moves the day to today.

- **A price set by hand** needs a reason, and the `override-price` action beside the command's own. It stays when the rest is priced again, until it is unset.
- **A discount on the whole document** is a percentage or an amount, with a reason. It also needs `override-price`, and is shared over the lines so that they add up to the total.
- **A low price** needs approval: one further below the listed price than `SalesSettings.largestDiscount`, or one of a variant that no list prices. `line.approval` shows it, and `send` asks the `ApprovalGate`. While that answers `"pending"`, `send` is refused with `sales.approval-pending`; call it again once the approval is given.
- **Tax** is an estimate, for show, by [the company's tax codes](../tax/README.md#quotations-and-orders) or the host's own. Lines carry their `taxCategory`, and the invoice's tax is worked out by whoever raises it.

A line can have `dimensions`, such as its cost centre or its project, which its figures are told apart by. They go with it to the order, to what finance is asked to invoice and to a replacement. Changing them prices nothing again. Nothing here checks them: see [dimensions](../ledger/README.md).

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

## Printing

`SalesDocuments` gives what a quotation (`quotation`) or a [sales order](orders.md#printing) (`order`) prints for its customer, as a [printed document](../core/documents.md): its lines and totals, who pays and who receives it, and until when it holds, each amount and day written in the company's locale or the one you ask for. Whoever may read it may print it. What is the company's own business, such as how a price came about and who approved it, is not on it.

- **`notice`** says that it is a draft, or that it was declined or has expired.
- **A line's amount** has its own discount off. What comes off the whole quotation is in `totals.discount`.
- **The tax** is the host's estimate, and is labelled so: the invoice has the tax itself. Where prices include it, it is beside the total and not added to it.
- **Earlier revisions** are not printed. [Keep a file](../templates/README.md#files) of what you send.

`SalesDocuments.layer` serves any provider of `Quotations` and `SalesOrders`:

```ts
import { Layer } from "effect";
import * as Document from "@thomasfosterau/effect-biz/Document";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as SalesDocuments from "@thomasfosterau/effect-biz/sales/SalesDocuments";

// It still needs the provider and the host's `CompanyRepository`.
export const layer = SalesDocuments.layer.pipe(
  Layer.provide([Document.layerUnbranded, Localisation.layerDefault]),
);

console.log(Layer.isLayer(layer)); // true
```

## Events

`sales.quotation.created`, `.updated`, `.sent`, `.accepted`, `.declined`, `.expired`, `.revised`, `.converted`, `.archived` and `.restored`. Each carries ids: the quotation, its number and revision, the company, the customer and the CRM's `opportunityId`, if it has one.
