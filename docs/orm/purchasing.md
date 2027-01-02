# Purchasing, in your database

`@thomasfosterau/effect-biz-orm/purchasing/Purchasing` is a provider of [purchasing](../purchasing/README.md): it keeps each company's requisitions, requests for quotation, orders, returns and suggestions in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package that purchasing needs.

## Example

`Purchasing.layer` provides every service of purchasing, over the tables that `Purchasing.module` makes. `buy` is the purchasing guide's own example, which knows nothing of either:

```ts
import { Array, BigDecimal, Effect, Layer, Option } from "effect";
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
import * as Catalogue from "@thomasfosterau/effect-biz-orm/catalogue/Catalogue";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as PurchaseRequisition from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisition";
import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz-orm/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as OrgChart from "@thomasfosterau/effect-biz/workflow/OrgChart";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as Purchasing from "@thomasfosterau/effect-biz-orm/purchasing/Purchasing";
import * as Workflow from "@thomasfosterau/effect-biz-orm/workflow/Workflow";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";

const AUD = Currency.make("AUD");
const one = new Quantity.Quantity({
  amount: Decimal.make("1"),
  unit: Quantity.UnitCode.make("EA"),
});

const buy = Effect.gen(function* () {
  const parties = yield* Parties.Parties;
  const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
  const orders = yield* PurchaseOrders.PurchaseOrders;
  const receiving = yield* Receiving.Receiving;

  const { id: supplierId } = yield* parties.create({
    details: new Party.Organisation({ legalName: "Kilns Pty Ltd", tradingNames: [] }),
    roles: ["supplier"],
  });
  const asked = yield* requisitions.create({
    lines: [
      {
        description: "Small kiln",
        quantity: one,
        estimatedPrice: Money.make(Decimal.make("900"), AUD),
        supplierId,
      },
    ],
  });
  yield* requisitions.submit(asked.id); // approved at once, by the policy below

  // One draft for each supplier: here there is one.
  const drafts = yield* orders.createFromRequisition(asked.id);
  const draft = yield* Effect.fromOption(Array.head(drafts));
  yield* orders.submit(draft.id);
  const { id, lines } = yield* orders.send(draft.id);

  yield* receiving.receive(id, {
    reference: "GR-1",
    lines: lines.map((line) => ({ lineId: line.id, quantity: one })),
  });
  const { number, status, lines: matched } = yield* receiving.matchData(id);
  return `${number}: ${status}, ${matched.map(({ toBill }) => BigDecimal.format(toBill))} to bill`;
});

const program = Effect.gen(function* () {
  yield* Migrator.run([
    Foundation.module,
    PartyDirectory.module,
    Catalogue.module,
    Workflow.module,
    Purchasing.module,
  ]);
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
  // A company numbers its documents, and says who approves them, once: when it is set up.
  const policies = yield* ApprovalPolicies.ApprovalPolicies;
  const documents = [
    [PurchaseRequisition.documentType, "PR-{#}", PurchaseRequisition.ENTITY],
    [PurchaseOrder.documentType, "PO-{#}", PurchaseOrder.ENTITY],
  ] as const;
  for (const [documentType, pattern, entity] of documents) {
    yield* NumberSequence.define({
      companyId,
      documentType,
      pattern: NumberSequence.Pattern.make(pattern),
    });
    yield* policies
      .create({ documentType: entity, rules: [{ name: "anything", steps: [] }] })
      .pipe(Tenancy.withCompany(companyId));
  }
  return yield* Tenancy.withCompany(buy, companyId);
});

const layer = Purchasing.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(Catalogue.layer({ rounding: "half-from-zero" }), Workflow.layer),
  ),
  Layer.provideMerge(PartyDirectory.layer),
  Layer.provide([
    InventoryUsage.layerNone, // `CatalogueLink.layerUsage`, of inventory
    ProductCosts.layerNone, // `CatalogueLink.layerCosts`
    OrgChart.layerEmpty, // who approves for whom
    ExchangeRate.layer([]), // the rates that quotes in several currencies are compared at
    Extension.layerEmpty,
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(SqlNumberSequences.layer.pipe(Layer.provideMerge(SqlCompanies.layer))),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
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
).then(console.log); // PO-0001: received, 1 to bill
```

Run the migrations with those of the host's other modules, before anything uses purchasing ([Migrations](../sql/migrations.md)). It reads parties, suppliers' terms, products and units through their services, [as a system principal](reading-others.md): allow `purchasing.look-up` `party:read`, `supplier-profile:read`, `product:list`, `unit:list` and `supplier-product:list`, which `Purchasing.lookUp` lists. It asks `Approvals`, and changes a supplier's terms, as the caller.

## Returns to suppliers

`Purchasing.layerReturns` provides [`PurchaseReturns`](../purchasing/returns.md). It is a layer of its own, as it asks for `ReturnedGoods`, which takes what goes back out of stock in the same transaction. With inventory kept here too, that is `PurchasingLink.layerReturnedGoods`:

```ts
import { Layer } from "effect";
import * as PurchasingLink from "@thomasfosterau/effect-biz-orm/inventory/PurchasingLink";
import * as Purchasing from "@thomasfosterau/effect-biz-orm/purchasing/Purchasing";

export const purchasing = Layer.merge(
  Purchasing.layer,
  Purchasing.layerReturns.pipe(Layer.provide(PurchasingLink.layerReturnedGoods)),
);

console.log(Layer.isLayer(purchasing)); // true
```

## Subscribers

Purchasing learns of approvals, merged parties and sales from their events. Give the host's `Dispatcher` those it needs, which [the purchasing guide](../purchasing/README.md#what-the-host-runs) describes:

```ts
import * as DropshipSubscriber from "@thomasfosterau/effect-biz-orm/purchasing/DropshipSubscriber";
import * as PurchasingSubscriber from "@thomasfosterau/effect-biz-orm/purchasing/PurchasingSubscriber";

// Beside your other subscribers, in the host's `Dispatcher`.
export const subscribers = [
  PurchasingSubscriber.applyDecisions,
  PurchasingSubscriber.recordLastPrices,
  PurchasingSubscriber.repointMerged,
  DropshipSubscriber.requestDropships,
  DropshipSubscriber.shipDropships,
];

console.log(subscribers.length); // 5
```

With [inventory](inventory.md) kept here too, its `PurchasingLink` records what arrives. For a warehouse or accounts of your own, make subscribers with `PurchasingSubscriber.recordReceipts`, `.recordBills` and `.recordNeeds`.

## Planning runs

`./purchasing/ReplenishmentRunner` runs the workflow of a [planning run](../purchasing/replenishment.md#running-it-on-a-schedule):

```ts
import { Effect, Layer } from "effect";
import * as ReplenishmentWorkflow from "@thomasfosterau/effect-biz/purchasing/ReplenishmentWorkflow";
import * as ReplenishmentRunner from "@thomasfosterau/effect-biz-orm/purchasing/ReplenishmentRunner";

// Your own stock, in place of this. With inventory it is `PurchasingLink.layerNeeds`.
const needs = Layer.succeed(ReplenishmentWorkflow.ReplenishmentNeeds, {
  needs: () => Effect.succeed([]),
});

// Give it the engine and what `Purchasing.layer` needs, beside your other workflows.
export const planning = ReplenishmentRunner.layer.pipe(Layer.provide(needs));

console.log(Layer.isLayer(planning)); // true
```

## On a supplier's timeline

`PurchasingTimeline.source` puts requests for quotation and purchase orders on the CRM's [timeline](../crm/activities.md#the-timeline-timeline) of their supplier, as [`SalesTimeline`](sales.md#on-a-customers-timeline) does for a customer: a party that is both has all of them on one.

| Entry | When |
| --- | --- |
| `purchasing.rfq-sent`, `-closed` | Of a request, for each supplier that was asked |
| `purchasing.order-sent`, `-delivered`, `-cancelled`, `-closed` | Of an order that was sent, and delivered each time that some of it came |

An entry has the document's number, what happened and a link to it: no price, reason, note or other supplier.

## How it is kept

| Table (with the prefix `effect_biz_`) | Holds |
| --- | --- |
| `purchase_requisitions` | One row for each requisition, with its lines as JSON. |
| `purchase_rfqs` | One row for each request for quotation, with its lines and quotes as JSON. |
| `purchase_orders` | One row for each order, with its lines, amendments, receipts, bills and what went back as JSON. |
| `purchase_returns` | One row for each return to a supplier, with its lines as JSON. |
| `purchase_suggestions` | One row for each suggestion. |

An index makes each number one document's alone within its company, and another each need one suggestion's within a run.

Orders keep the names and addresses they were sent with, and so personal data: privacy tooling must include that table.
