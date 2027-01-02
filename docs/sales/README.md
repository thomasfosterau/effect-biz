# Sales

Sales for effect-biz: what a company offers its customers, what they order, how that is fulfilled and invoiced, and what they send back. A quotation holds its prices and becomes an order once it is accepted. An order tells the rest of the business what to reserve, ship and invoice, and follows how far that has come.

It sells what the [catalogue](../catalogue/README.md) has, at its prices, to the [parties](../party/README.md) a company has as customers. It keeps no stock, raises no invoice and works out no tax: other modules, or the host, do that through events and ports.

Every command and read is authorised by effect-auth's `Authorizer`. Install `@thomasfosterau/effect-auth`, an optional peer of the package.

The guides: [quotations](quotations.md), [sales orders](orders.md), [invoicing](invoicing.md), [returns](returns.md), [reports of what was ordered](reports.md), [web APIs](apis.md).

It says nothing of who keeps the records. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/sales.md) runs the example below.
- **Somewhere else.** Each service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## Example

A quotation for work that is not in the catalogue, accepted and made an order:

```ts
import { BigDecimal, Effect, Option } from "effect";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Quotation from "@thomasfosterau/effect-biz/sales/Quotation";
import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";

const AUD = Currency.make("AUD");

const sell = Effect.gen(function* () {
  const parties = yield* Parties.Parties;
  const quotations = yield* Quotations.Quotations;
  const orders = yield* SalesOrders.SalesOrders;

  const acme = yield* parties.create({
    details: new Party.Organisation({ legalName: "Acme Pty Ltd", tradingNames: [] }),
    roles: ["customer"],
  });
  const quotation = yield* quotations.create({
    customerId: acme.id,
    lines: [
      {
        description: "Installation",
        quantity: new Quantity.Quantity({
          amount: Decimal.make("6"),
          unit: Quantity.UnitCode.make("HUR"),
        }),
        unitPrice: Money.make(Decimal.make("95"), AUD),
      },
    ],
  });
  yield* quotations.send(quotation.id);
  yield* quotations.accept(quotation.id);

  const draft = yield* orders.createFromQuotation(quotation.id);
  const order = yield* orders.confirm(draft.id);
  const { payable } = order.totals;
  return `${order.number}: ${order.status}, ${payable.currency} ${BigDecimal.format(payable.amount)}`;
});

// A company numbers its documents once, when it is set up.
export const program = Effect.gen(function* () {
  const { id: companyId } = yield* Company.create({
    legalName: "Example Pty Ltd",
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: AUD,
    country: Country.CountryCode.make("AU"),
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: new Rounding.RoundingPolicy({ mode: "half-from-zero", scale: 2 }),
  });
  yield* NumberSequence.define({
    companyId,
    documentType: Quotation.documentType,
    pattern: NumberSequence.Pattern.make("Q-{#}"),
  });
  yield* NumberSequence.define({
    companyId,
    documentType: SalesOrder.documentType,
    pattern: NumberSequence.Pattern.make("SO-{#}"),
  });
  return yield* Tenancy.withCompany(sell, companyId);
});

console.log(Effect.isEffect(program)); // true
```

The program names only services, so nothing in it says where sales is kept. [Sales, in your database](../orm/sales.md) runs it: `SO-1: confirmed, AUD 570`.

## What the host gives

| Port or setting | What it answers | Unless given |
| --- | --- | --- |
| `./sales/ApprovalGate` | Whether a low price, a hold's release or a return is approved. Fill it with your approvals, such as the [workflow module's](../workflow/README.md). | `layerOpen`: always |
| `./sales/CreditExposure` | What a customer was invoiced for and has not paid. | `layerNone`: nothing. [`SalesLink`](../orm/receivables.md#credit-limits) of `effect-biz-orm` answers from receivables |
| `./sales/TaxEstimates` | The tax on each line, for show. | `layerNone`: no estimate. [`./tax/SalesTax`](../tax/README.md#quotations-and-orders) estimates by the company's tax codes |
| `./sales/SalesSettings` | How long a quotation holds, how far below the listed price staff may go, and the restocking fee. | 30 days, any price, no fee |

Give each company that sells a number sequence for `Quotation.documentType`, `SalesOrder.documentType` and `SalesReturn.documentType`.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./sales/Quotations` | The `Quotations` service: `create`, `update`, the line commands, `reprice`, `send`, `accept`, `decline`, `expireDue`, `revise` and the reads; its action catalogue and `make`. |
| `./sales/Quotation` | The `Quotation` entity, its earlier revisions, the commands' inputs and `QuotationQuery`. |
| `./sales/SalesOrders` | The `SalesOrders` service: `create`, `createFromQuotation`, `confirm`, the holds, `amend`, `cancel`, `deliver`, `recordFulfilment`, `orderBook` and the rest; its action catalogue and `make`. |
| `./sales/SalesOrder` | The `SalesOrder` entity, its lines, holds, amendments and milestones, how its status follows from them, the commands' inputs and `SalesOrderQuery`. |
| `./sales/Line` | A document's lines, and the inputs that add and change one. |
| `./sales/Invoicing` | The `Invoicing` service: what of an order may be invoiced, asking for it, and recording what finance did. |
| `./sales/SalesReturns` | The `SalesReturns` service: `request`, `approve`, `reject`, `receive` and `complete`; its action catalogue and `make`. |
| `./sales/SalesReturn` | The `SalesReturn` entity, its reasons and dispositions, the commands' inputs and `SalesReturnQuery`. |
| `./sales/Bookings` | The report of what customers ordered: its dimensions and measures, for whoever asks for it. |
| `./sales/SalesReports` | What [customers ordered](reports.md), added up by day, customer, product and the like. |
| `./sales/SalesDocuments`, `./sales/QuotationDocument`, `./sales/SalesOrderDocument` | What quotations and orders [print](quotations.md#printing), and the service that gives it. |
| `./sales/ApprovalGate`, `./sales/CreditExposure`, `./sales/TaxEstimates`, `./sales/SalesSettings` | What the host answers and decides. |
| `./sales/QuotationEvent`, `./sales/SalesOrderEvent`, `./sales/SalesReturnEvent` | The domain events the commands record. |
| `./sales/HttpApi` | The services over JSON:API, a group for each. Needs `@thomasfosterau/effect-jsonapi`. |
| `./sales/Rpc` | The services over `effect/rpc`, a group for each. |
| `./sales/Client` | Typed clients of both, for browsers. Needs `@thomasfosterau/effect-jsonapi`. |
