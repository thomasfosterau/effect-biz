# Sales

Sales for effect-biz: what a company offers its customers, what they order, how that is fulfilled and invoiced, and what they send back. A quotation holds its prices and becomes an order once it is accepted. An order tells the rest of the business what to reserve, ship and invoice, and follows how far that has come.

It sells what the [catalogue](../catalogue/README.md) has, at its prices, to the [parties](../party/README.md) a company has as customers. It keeps no stock, raises no invoice and works out no tax: other modules, or the host, do that through events and ports.

Every command and read is authorised by effect-auth's `Authorizer`. Install `@thomasfosterau/effect-auth`, an optional peer of the package.

The guides: [quotations](quotations.md), [sales orders](orders.md), [invoicing](invoicing.md), [returns](returns.md), [storage and web APIs](storage-and-apis.md).

## Example

A quotation for work that is not in the catalogue, accepted and made an order:

```ts
import { BigDecimal, Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as CategoryRepository from "@thomasfosterau/effect-biz/catalogue/CategoryRepository";
import * as DiscountRuleRepository from "@thomasfosterau/effect-biz/catalogue/DiscountRuleRepository";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as Kits from "@thomasfosterau/effect-biz/catalogue/Kits";
import * as PriceListItemRepository from "@thomasfosterau/effect-biz/catalogue/PriceListItemRepository";
import * as PriceListRepository from "@thomasfosterau/effect-biz/catalogue/PriceListRepository";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as ProductRepository from "@thomasfosterau/effect-biz/catalogue/ProductRepository";
import * as UnitRepository from "@thomasfosterau/effect-biz/catalogue/UnitRepository";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
import * as ApprovalGate from "@thomasfosterau/effect-biz/sales/ApprovalGate";
import * as CreditExposure from "@thomasfosterau/effect-biz/sales/CreditExposure";
import * as Quotation from "@thomasfosterau/effect-biz/sales/Quotation";
import * as QuotationRepository from "@thomasfosterau/effect-biz/sales/QuotationRepository";
import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrderRepository from "@thomasfosterau/effect-biz/sales/SalesOrderRepository";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as TaxEstimates from "@thomasfosterau/effect-biz/sales/TaxEstimates";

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
const program = Effect.gen(function* () {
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

const stores = Layer.mergeAll(
  NumberSequence.layerMemory.pipe(Layer.provideMerge(Company.layerMemory)),
  PartyRepository.layerMemory,
  ProfileRepository.layerMemory,
  CategoryRepository.layerMemory,
  ProductRepository.layerMemory,
  UnitRepository.layerMemory,
  PriceListRepository.layerMemory,
  PriceListItemRepository.layerMemory,
  DiscountRuleRepository.layerMemory,
  QuotationRepository.layerMemory,
  SalesOrderRepository.layerMemory,
);

const layer = Layer.merge(Quotations.layer, SalesOrders.layer).pipe(
  Layer.provide([Kits.layer, Pricing.layer({ rounding: "half-from-zero" })]),
  Layer.provideMerge(Parties.layer),
  Layer.provide([
    ApprovalGate.layerOpen,
    CreditExposure.layerNone,
    TaxEstimates.layerNone,
    InventoryUsage.layerNone,
    ProductCosts.layerNone,
    ExchangeRate.layer([]),
    Extension.layerEmpty,
    EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(stores),
  Layer.provideMerge(UnitOfWork.layerMemory),
  Layer.provideMerge(Localisation.layerDefault),
  Layer.provideMerge(Id.layer),
);

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // SO-1: confirmed, AUD 570
```

## What the host gives

| Port or setting | What it answers | Unless given |
| --- | --- | --- |
| `./sales/ApprovalGate` | Whether a low price, a hold's release or a return is approved. Fill it with your approvals, such as the [workflow module's](../workflow/README.md). | `layerOpen`: always |
| `./sales/CreditExposure` | What a customer was invoiced for and has not paid. | `layerNone`: nothing |
| `./sales/TaxEstimates` | The tax on each line, for show. | `layerNone`: no estimate. [`./tax/SalesTax`](../tax/README.md#quotations-and-orders) estimates by the company's tax codes |
| `./sales/SalesSettings` | How long a quotation holds, how far below the listed price staff may go, and the restocking fee. | 30 days, any price, no fee |

Give each company that sells a number sequence for `Quotation.documentType`, `SalesOrder.documentType` and `SalesReturn.documentType`.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./sales/Quotations` | The `Quotations` service: `create`, `update`, the line commands, `reprice`, `send`, `accept`, `decline`, `expireDue`, `revise` and the reads; its action catalogue and `layer`. |
| `./sales/Quotation` | The `Quotation` entity, its earlier revisions, and the commands' inputs. |
| `./sales/SalesOrders` | The `SalesOrders` service: `create`, `createFromQuotation`, `confirm`, the holds, `amend`, `cancel`, `deliver`, `recordFulfilment`, `orderBook` and the rest; its action catalogue and `layer`. |
| `./sales/SalesOrder` | The `SalesOrder` entity, its lines, holds, amendments and milestones, how its status follows from them, and the commands' inputs. |
| `./sales/Line` | A document's lines, and the inputs that add and change one. |
| `./sales/Invoicing` | The `Invoicing` service: what of an order may be invoiced, asking for it, and recording what finance did. |
| `./sales/SalesReturns` | The `SalesReturns` service: `request`, `approve`, `reject`, `receive` and `complete`; its action catalogue and `layer`. |
| `./sales/SalesReturn` | The `SalesReturn` entity, its reasons and dispositions, and the commands' inputs. |
| `./sales/ApprovalGate`, `./sales/CreditExposure`, `./sales/TaxEstimates`, `./sales/SalesSettings` | What the host answers and decides. |
| `./sales/CustomerOrders` | When customers last ordered, for the party module's `LastOrders` port. |
| `./sales/SalesSubscriber` | The subscribers that ask for invoices, follow the warehouse, and follow parties and products. |
| `./sales/QuotationEvent`, `./sales/SalesOrderEvent`, `./sales/SalesReturnEvent` | The domain events the commands record. |
| `./sales/QuotationRepository`, `./sales/SalesOrderRepository`, `./sales/SalesReturnRepository` | The persistence ports, each with a `layerMemory`. |
| `./sales/Sql` | The repositories over Postgres, SQLite and Cloudflare D1: the tables' migrations (`module`) and `layer`. |
| `./sales/HttpApi` | The services over JSON:API, a group for each. Needs `@thomasfosterau/effect-jsonapi`. |
| `./sales/Rpc` | The services over `effect/rpc`, a group for each. |
