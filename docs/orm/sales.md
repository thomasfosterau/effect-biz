# Sales, in your database

`@thomasfosterau/effect-biz-orm/sales/Sales` is a provider of [sales](../sales/README.md): it keeps each tenant's quotations, orders and returns in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package that sales needs.

## Example

`Sales.layer` provides every service, over the tables that `Sales.module` makes. The program is the [guide to sales](../sales/README.md#example)' own, which knows nothing of either:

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
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as Catalogue from "@thomasfosterau/effect-biz-orm/catalogue/Catalogue";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as ApprovalGate from "@thomasfosterau/effect-biz/sales/ApprovalGate";
import * as CreditExposure from "@thomasfosterau/effect-biz/sales/CreditExposure";
import * as Quotation from "@thomasfosterau/effect-biz/sales/Quotation";
import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as TaxEstimates from "@thomasfosterau/effect-biz/sales/TaxEstimates";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz-orm/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as Sales from "@thomasfosterau/effect-biz-orm/sales/Sales";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";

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

// The tables.
const migrate = Migrator.run([
  Foundation.module,
  PartyDirectory.module,
  Catalogue.module,
  Sales.module,
]);

const stores = SqlNumberSequences.layer.pipe(Layer.provideMerge(SqlCompanies.layer));

const layer = Sales.layer.pipe(
  Layer.provide(Catalogue.layer({ rounding: "half-from-zero" })),
  Layer.provideMerge(PartyDirectory.layer),
  Layer.provide([
    ApprovalGate.layerOpen,
    CreditExposure.layerNone,
    TaxEstimates.layerNone,
    InventoryUsage.layerNone,
    ProductCosts.layerNone,
    ExchangeRate.layer([]),
    Extension.layerEmpty,
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(stores),
  Layer.provideMerge(EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer()))),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(Layer.merge(Id.layer, Localisation.layerDefault)),
);

Effect.runPromise(
  Effect.andThen(migrate, program).pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // SO-1: confirmed, AUD 570
```

Run the migrations with those of the host's other modules, before anything uses sales ([Migrations](../sql/migrations.md)). It reads parties, their profiles and products through their services, [as a system principal](reading-others.md): allow `sales.look-up` `party:read`, `customer-profile:read`, `product:read` and `product:list`, which `Sales.lookUp` lists. It prices through the catalogue's `Pricing`.

## Subscribers

Give these to the host's [`Dispatcher`](../core/events.md):

```ts
import { Effect } from "effect";
import * as SalesSubscriber from "@thomasfosterau/effect-biz-orm/sales/SalesSubscriber";

export const subscribers = Effect.all([
  // Asks finance for invoices as orders go on, by each order's policy.
  SalesSubscriber.requestInvoices,
  // When parties are merged, their documents name the survivor.
  SalesSubscriber.repointMerged,
  // Drafts have a product's name and SKU as they are now.
  SalesSubscriber.refreshProducts,
]);

console.log(Effect.isEffect(subscribers)); // true
```

`SalesSubscriber.recordFulfilment` and `recordReceipts` make subscribers of another module's events, for what was shipped and what came back. With [inventory](inventory.md) in the same database, its `SalesLink` has them.

## When customers last ordered

`CustomerOrders.layerLastOrders` answers the party module's `LastOrders` port from these orders. [The CRM](crm.md)'s segments ask it.

## On a customer's timeline

`SalesTimeline.source` puts quotations, orders and returns on the CRM's [timeline](../crm/activities.md#the-timeline-timeline) of their customer. Each entry has the document's number, what happened and a link to it:

| Entry | When |
| --- | --- |
| `sales.quotation-sent`, `-accepted`, `-declined`, `-expired` | Of each revision |
| `sales.order-confirmed`, `-fulfilled`, `-cancelled`, `-closed` | Of an order that was confirmed. One that was fulfilled before the host ran `0002_add_order_fulfilled` does not say when. |
| `sales.return-requested`, `-approved`, `-completed`, `-rejected` | Of a return |

**Whoever may read the timeline sees them**, whatever the policies on sales say, so none has a price, a reason or a note. A document that is archived is not on it.

```ts
import { Effect, Layer } from "effect";
import * as Crm from "@thomasfosterau/effect-biz-orm/crm/Crm";
import * as PurchasingTimeline from "@thomasfosterau/effect-biz-orm/purchasing/PurchasingTimeline";
import * as SalesTimeline from "@thomasfosterau/effect-biz-orm/sales/SalesTimeline";

export const timeline = Crm.layerTimeline(
  Effect.all([SalesTimeline.source, PurchasingTimeline.source]),
);

console.log(Layer.isLayer(timeline)); // true
```

## How it is kept

| Table (with the prefix `effect_biz_`) | Holds |
| --- | --- |
| `sales_quotations` | One row for each quotation, with its lines and earlier revisions as JSON. |
| `sales_orders` | One row for each order, with its lines, holds, amendments, milestones, invoice requests and credits as JSON. |
| `sales_returns` | One row for each return, with its lines as JSON. |
| `sales_bookings` | What each line adds to the [report of what was ordered](../sales/reports.md). Made by `SalesReports.module`. |

An index makes each number one document's alone within its company. Lists by customer, status, day priced on, sales representative and opportunity each use one. A `find` that filters or sorts by any field but those that `Sales.layer`'s documentation names is a `ValidationError`.

Quotations and orders keep the names and addresses they were raised with, and so personal data. Whatever erases or exports a person's data has to include both tables.

## The reports

`@thomasfosterau/effect-biz-orm/sales/SalesReports` keeps the [report of what was ordered](../sales/reports.md). It is apart from `Sales`, for a host that wants it: give `SalesReports.module` to `Migrator.run`, and its `layer` to core's.

```ts
import { Layer } from "effect";
import * as SalesReports from "@thomasfosterau/effect-biz/sales/SalesReports";
import * as SqlSalesReports from "@thomasfosterau/effect-biz-orm/sales/SalesReports";

export const reports = SalesReports.layer.pipe(Layer.provideMerge(SqlSalesReports.layer));

console.log(SqlSalesReports.module.name); // sales-reports
```

It has a row for each line of a confirmed order, with ids, codes and amounts, and no name. They may all be deleted and written again with `SalesReports.rebuildBookings`.
