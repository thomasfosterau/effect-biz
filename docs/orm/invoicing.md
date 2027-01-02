# Invoicing, in your database

`@thomasfosterau/effect-biz-orm/invoicing/Invoicing` is a provider of [invoicing](../invoicing/README.md): it keeps each company's invoices and [credit notes](../invoicing/credit-notes.md) in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package.

## Example

`Invoicing.layer` provides `Invoices` and `CreditNotes`, over the tables that `Invoicing.module` makes. `billDay` is the invoicing guide's own example, which knows nothing of either:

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
import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as InvoicePostings from "@thomasfosterau/effect-biz/invoicing/InvoicePostings";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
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
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Catalogue from "@thomasfosterau/effect-biz-orm/catalogue/Catalogue";
import * as Invoicing from "@thomasfosterau/effect-biz-orm/invoicing/Invoicing";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";
import * as PaymentTerms from "@thomasfosterau/effect-biz-orm/payment-terms/PaymentTerms";
import * as Tax from "@thomasfosterau/effect-biz-orm/tax/Tax";

const AUD = Currency.make("AUD");

const billDay = Effect.fnUntraced(function* (customerId: Party.PartyId) {
  const invoices = yield* Invoices.Invoices;
  const amount = Money.make(Decimal.make("960"), AUD);
  const draft = yield* invoices.create({
    customerId,
    lines: [{ description: "Consulting, one day", amount }],
  });
  const { number, total } = yield* invoices.issue(draft.id);

  return `${Option.getOrThrow(number)}: ${BigDecimal.format(total.amount)}`;
});

// Once for each company: how its invoices are numbered, and the tax on what it sells.
const setUp = Effect.gen(function* () {
  yield* NumberSequence.define({
    companyId: yield* Tenancy.currentCompany,
    documentType: Invoice.documentType,
    pattern: NumberSequence.Pattern.make("INV-{#}"),
  });
  const { id: taxCodeId } = yield* TaxCodes.TaxCodes.use((codes) =>
    codes.create({
      code: "GST",
      name: "GST on sales",
      use: "sales",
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
    settings.configure({ rules: [{ use: "sales", taxCodeId }] }),
  );
});

const program = Effect.gen(function* () {
  yield* Migrator.run([
    Foundation.module,
    PartyDirectory.module,
    Catalogue.module,
    PaymentTerms.module,
    Tax.module,
    Invoicing.module,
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
  const { id: customerId } = yield* Parties.Parties.use((parties) =>
    parties.create({
      details: new Party.Organisation({ legalName: "Buyer Pty Ltd", tradingNames: [] }),
      roles: ["customer"],
    }),
  );
  return yield* setUp.pipe(Effect.andThen(billDay(customerId)), Tenancy.withCompany(companyId));
});

const layer = Invoicing.layer.pipe(
  Layer.provideMerge(Taxes.layer),
  Layer.provideMerge(Layer.mergeAll(Tax.layer, PaymentTerms.layer)),
  Layer.provide(Catalogue.layer({ rounding: "half-from-zero" })),
  Layer.provideMerge(PartyDirectory.layer),
  Layer.provide([
    InventoryUsage.layerNone, // `CatalogueLink.layerUsage`, of inventory
    ProductCosts.layerNone, // `CatalogueLink.layerCosts`
    InvoicePostings.layerNone, // posts nothing: give `LedgerLink.layerPostings`, over a ledger
    ExchangeRate.layer([]), // the rates that other currencies are converted at
    Extension.layerEmpty,
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(SqlNumberSequences.layer.pipe(Layer.provideMerge(SqlCompanies.layer))),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(Layer.merge(Id.layer, Localisation.layerDefault)),
);

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // INV-0001: 1056
```

Run the migrations with those of the host's other modules, before anything uses the services ([Migrations](../sql/migrations.md)).

## What the host allows

An invoice's customer is read as the caller, who needs `party:read`. What it is for, its customer's terms, its tax and its due days are worked out [as the system principal](reading-others.md) `invoicing.work-out`, because whoever writes an invoice may not see the tax settings. `Invoicing.lookUp` lists what to allow it: `party:read`, `customer-profile:read`, `product:list`, `payment-term:read`, `tax-code:read`, `tax-code:list`, `tax-settings:read`. Without them no invoice can be written (`Unavailable`). A credit note needs neither: it has its invoice's customer and tax.

## Subscribers

`LedgerLink.postInvoices` [posts invoices and credit notes to the ledger](../invoicing/ledger.md), and `SalesLink`'s [raise the invoices that sales orders ask for](../invoicing/sales.md).

When customers are merged, `InvoicingSubscriber.repointMerged` moves their invoices and credit notes to the one that is left. Give it to the host's `Dispatcher`. The names and addresses on them stay as they were sent.

## How it is kept

- **One row for each invoice**, in `effect_biz_invoicing_invoices`, with its lines, its tax, its schedule and its base-currency amounts as JSON.
- **One row for each credit note**, in `effect_biz_invoicing_credit_notes`. Issuing or voiding one writes its invoice's row too, so that two at once can't both take the last of an invoice.
- **A number** is one invoice's, or one credit note's, alone within its company: a unique index holds it.
- **A `requestKey`** is one invoice's, or one credit note's, alone within its tenant, in the same way.
- **The names and addresses** a document was issued with are in its row, and so personal data: privacy tooling must include both tables.
- **Ids** are UUIDs. Any other is `NotFound`.
