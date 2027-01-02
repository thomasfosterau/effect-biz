# Bills, in your database

`@thomasfosterau/effect-biz-orm/bills/Bills` is a provider of [bills](../bills/README.md): it keeps them in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package.

## Example

`Bills.layer` provides the services, over the tables that `Bills.module` makes. `enter` is the module's own example, which knows nothing of either:

```ts
import { BigDecimal, Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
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
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as Bills from "@thomasfosterau/effect-biz/bills/Bills";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz-orm/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
import * as Taxes from "@thomasfosterau/effect-biz/tax/Taxes";
import * as TaxSettings from "@thomasfosterau/effect-biz/tax/TaxSettings";
import * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import * as OrgChart from "@thomasfosterau/effect-biz/workflow/OrgChart";
import * as Storage from "@thomasfosterau/effect-biz-orm/bills/Bills";
import * as Catalogue from "@thomasfosterau/effect-biz-orm/catalogue/Catalogue";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";
import * as PaymentTerms from "@thomasfosterau/effect-biz-orm/payment-terms/PaymentTerms";
import * as Purchasing from "@thomasfosterau/effect-biz-orm/purchasing/Purchasing";
import * as Tax from "@thomasfosterau/effect-biz-orm/tax/Tax";
import * as Workflow from "@thomasfosterau/effect-biz-orm/workflow/Workflow";

const enter = Effect.gen(function* () {
  const parties = yield* Parties.Parties;
  const bills = yield* Bills.Bills;
  const { id: supplierId } = yield* parties.create({
    details: new Party.Organisation({ legalName: "Landlords Pty Ltd", tradingNames: [] }),
    roles: ["supplier"],
  });
  const rent: Bill.CreateInput = {
    supplierId,
    supplierNumber: "INV 7",
    date: CalendarDate.CalendarDate.make("2026-07-01"),
    lines: [
      {
        description: "Rent of the shop, July",
        quantity: new Quantity.Quantity({
          amount: Decimal.make("1"),
          unit: Quantity.UnitCode.make("EA"),
        }),
        unitPrice: Money.make(Decimal.make("1000"), Currency.make("AUD")),
      },
    ],
  };
  const { id } = yield* bills.create(rent);
  // The same bill again, as somebody else typed it.
  const again = yield* Effect.flip(bills.create({ ...rent, supplierNumber: "inv7" }));

  const { number, status, total } = yield* bills.submit(id);
  return `${number}: ${status}, ${BigDecimal.format(total.amount)}; then ${again._tag}`;
});

// What a company that is billed has to have once: a number sequence, an approval policy and tax.
const setUp = Effect.gen(function* () {
  yield* NumberSequence.define({
    companyId: yield* Tenancy.currentCompany,
    documentType: Bill.documentType,
    pattern: NumberSequence.Pattern.make("BILL-{#}"),
  });
  yield* ApprovalPolicies.ApprovalPolicies.use((policies) =>
    policies.create({ documentType: Bill.ENTITY, rules: [{ name: "anything", steps: [] }] }),
  );
  const { id: taxCodeId } = yield* TaxCodes.TaxCodes.use((codes) =>
    codes.create({
      code: "GST-PAID",
      name: "GST on purchases",
      use: "purchases",
      kind: "taxable",
      rates: [
        {
          from: CalendarDate.CalendarDate.make("2000-07-01"),
          percentage: new Percentage.Percentage({ value: Decimal.make("10") }),
        },
      ],
    }),
  );
  yield* TaxSettings.TaxSettings.use((settings) =>
    settings.configure({ rules: [{ use: "purchases", taxCodeId }] }),
  );
});

const program = Effect.gen(function* () {
  yield* Migrator.run([
    Foundation.module,
    PartyDirectory.module,
    Catalogue.module,
    Workflow.module,
    Purchasing.module,
    PaymentTerms.module,
    Tax.module,
    Storage.module,
  ]);
  const { id: companyId } = yield* Company.create({
    legalName: "Example Pty Ltd",
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: Currency.make("AUD"),
    country: Country.CountryCode.make("AU"),
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: new Rounding.RoundingPolicy({ mode: "half-from-zero", scale: 2 }),
  });
  return yield* Tenancy.withCompany(Effect.andThen(setUp, enter), companyId);
});

const layer = Storage.layer.pipe(
  // What bills read: orders, tax, payment terms, and who the supplier is.
  Layer.provideMerge(
    Layer.mergeAll(Purchasing.layer, Taxes.layer, PaymentTerms.layer).pipe(
      Layer.provideMerge(Tax.layer),
    ),
  ),
  Layer.provideMerge(
    Layer.mergeAll(Catalogue.layer({ rounding: "half-from-zero" }), Workflow.layer),
  ),
  Layer.provideMerge(PartyDirectory.layer),
  Layer.provide([
    InventoryUsage.layerNone, // `CatalogueLink.layerUsage`, of inventory
    ProductCosts.layerNone, // `CatalogueLink.layerCosts`
    OrgChart.layerEmpty, // who approves for whom
    ExchangeRate.layer([]), // the rates of bills in other currencies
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
).then(console.log); // BILL-0001: approved, 1100; then AlreadyExists
```

Run the migrations with those of the host's other modules, before anything uses the service ([Migrations](../sql/migrations.md)). It reads parties through their service, [as a system principal](reading-others.md): allow `bills.look-up` `party:read`, which `Bills.lookUp` lists.

## Subscribers

Give the host's `Dispatcher` all three, which [the bills guide](../bills/README.md#what-the-host-gives) describes:

```ts
import * as BillsSubscriber from "@thomasfosterau/effect-biz-orm/bills/BillsSubscriber";

// Beside your other subscribers, in the host's `Dispatcher`.
export const subscribers = [
  BillsSubscriber.applyDecisions,
  BillsSubscriber.recordOrders,
  BillsSubscriber.repointMerged,
];

console.log(subscribers.length); // 3
```

Where bills are [posted to the ledger](../bills/ledger.md), `LedgerLink.postBills` joins them, and `InventoryLink.clearReceipts` from `bills/InventoryLink` where stock is kept in this database too. Give it `PurchaseReturns`, which [`Purchasing.layerReturns`](purchasing.md#returns-to-suppliers) provides. It is a file of its own, which loads the inventory module, and reads orders, returns to suppliers, receipts and stock as the system principal `bills.clear-receipts`: allow it `purchase-order:read`, `purchase-return:read`, `stock-receipt:read`, `stock:read` (`InventoryLink.lookUp`).

When two suppliers that were merged each have a bill of the same number, the one that was merged away keeps its bill under its own name: void whichever is the copy.

## How it is kept

- **One row for each bill**, in `effect_biz_bills`, with its lines, tax and schedule as JSON.
- **A supplier's number** is one bill's alone for its company, supplier and kind, whatever its case and spaces, unless it was voided: a unique index holds it, however many enter it at once.
- **The company's own number** is unique within the company, as another index holds.
- **What approved bills have of each order** is a row of `effect_biz_billed_orders`, written with the bill. Two bills of one order that are approved at once both change it, so the second is matched again after the first.
- **What came of each order**, and what was put right of it, is a row of `effect_biz_order_clearings`, which `InventoryLink` alone writes.
- **A company's settings** are its one row of `effect_biz_bill_settings`.
- **Ids** are UUIDs. Any other is `NotFound`.

Bills keep the supplier's name and address as they were, and so personal data: privacy tooling must include the table.
