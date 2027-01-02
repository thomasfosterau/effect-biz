# Configurator, in your database

`@thomasfosterau/effect-biz-orm/configurator/Configurator` is a provider of [the configurator](../configurator/README.md): it keeps configurable products and their configurations in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package.

## Example

`StoredConfigurator.layer` provides `ConfigurableProducts` and `Configurator`, over the tables that `StoredConfigurator.module` makes. `configureDesk` is the module's own example, which knows nothing of either:

```ts
import { Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Catalogue from "@thomasfosterau/effect-biz-orm/catalogue/Catalogue";
import * as StoredConfigurator from "@thomasfosterau/effect-biz-orm/configurator/Configurator";
import * as Manufacturing from "@thomasfosterau/effect-biz-orm/manufacturing/Manufacturing";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as ConfigurableProducts from "@thomasfosterau/effect-biz/configurator/ConfigurableProducts";
import * as Configurator from "@thomasfosterau/effect-biz/configurator/Configurator";
import type * as Formula from "@thomasfosterau/effect-biz/configurator/Formula";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";

const metres = Quantity.UnitCode.make("MTK");

// A desk of any width, whose top costs 200 a square metre when it is oak.
const configureDesk = Effect.fnUntraced(function* (
  desk: Product.ProductId,
  oak: Product.VariantId,
) {
  const products = yield* ConfigurableProducts.ConfigurableProducts;
  const configurator = yield* Configurator.Configurator;
  const area: Formula.Formula = {
    _tag: "Product",
    of: [
      { _tag: "Input", group: "width" },
      { _tag: "Value", value: Decimal.make("0.0008") }, // 800 mm deep, in square metres
    ],
  };
  yield* products.create({
    productId: desk,
    groups: [
      {
        _tag: "Number",
        code: "width",
        name: "Width",
        unit: "mm",
        minimum: Decimal.make("900"),
        maximum: Decimal.make("2400"),
        step: Decimal.make("100"),
      },
      {
        _tag: "Options",
        code: "top",
        name: "Top",
        isRequired: true,
        options: [
          {
            code: "oak",
            name: "Oak",
            effects: {
              prices: [
                { amounts: [Money.make(Decimal.make("200"), Currency.make("AUD"))], times: area },
              ],
              components: [{ variantId: oak, quantity: area, unit: metres }],
            },
          },
          { code: "none", name: "No top" },
        ],
      },
    ],
    rules: [
      {
        _tag: "Limits",
        when: { _tag: "Chosen", group: "top", option: "oak" },
        group: "width",
        maximum: { _tag: "Value", value: Decimal.make("2000") },
        reason: "Oak comes no wider than 2 m",
      },
    ],
  });

  const wide = { group: "width", value: Decimal.make("2400") };
  const oakTop = { group: "top", options: ["oak"] };
  const { problems } = yield* configurator.check({ productId: desk, choices: [wide, oakTop] });
  const { configuration } = yield* configurator.configure({
    productId: desk,
    choices: [{ ...wide, value: Decimal.make("1500") }, oakTop],
  });

  return [...problems.map(({ reason }) => reason), configuration.description].join("; ");
});

const program = Effect.gen(function* () {
  yield* Migrator.run([
    Foundation.module,
    PartyDirectory.module,
    Catalogue.module,
    Manufacturing.module,
    StoredConfigurator.module,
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
  const products = yield* Products.Products;
  const desk = yield* products.create({
    name: "Desk",
    kind: "stocked",
    baseUnit: Quantity.UnitCode.make("EA"),
    isManufacturable: true,
  });
  const oak = yield* products.create({ name: "Oak panel", kind: "stocked", baseUnit: metres });

  return yield* configureDesk(desk.id, oak.variants[0].id).pipe(Tenancy.withCompany(companyId));
});

const layer = StoredConfigurator.layer.pipe(
  Layer.provideMerge(Manufacturing.layer),
  Layer.provideMerge(
    Catalogue.layer({ rounding: "half-from-zero" }).pipe(
      Layer.provide(StoredConfigurator.layerConfiguredPrices), // what options add to a price
    ),
  ),
  Layer.provide(PartyDirectory.layer),
  Layer.provide([
    InventoryUsage.layerNone,
    ExchangeRate.layer([]),
    ProductCosts.layerNone,
    Extension.layerEmpty,
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(SqlCompanies.layer),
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
).then(console.log); // Oak comes no wider than 2 m; Width 1500 mm, Top Oak
```

Run the migrations with those of the host's other modules, before anything uses the services ([Migrations](../sql/migrations.md)).

## Prices

Give `layerConfiguredPrices` to the catalogue's layer, as above. Without it, a configured variant has a price only where a price list names it, and is otherwise refused with `catalogue.unknown-configuration`.

## What the host allows

The configurator asks the catalogue and manufacturing as the system principal `configurator.configure`, so whoever configures a product needs no permission to change either. The host's policies must let it: give them `LookUp.policies([StoredConfigurator.lookUp])` ([Modules that read each other](reading-others.md)). The same principal is who the variants, bills and routings say made them; the configuration says who configured it.

Whoever asks for a price needs `pricing:quote` of their own too.

## Made to order

`configurator/SalesLink.makeToOrder` is a subscriber that plans a work order for each configured line of a sales order, once the order is confirmed and nothing holds it. Give it to the host's `Dispatcher` with the others, and its `lookUp` to the host's policies. It needs the sales module, inventory and `manufacturing/WorkOrders`.

- **The work order** is made by the configuration's own bill of materials and routing, in the warehouse that the sales order names, or the company's only one. Its `origin` is the line.
- **It is due** on the day the customer asked for. When they named none, it starts today.
- **It is only planned.** Staff release it.
- **An amendment** that takes more has the rest planned, in a work order of its own. After one that takes less, or a cancellation, the work stays as it is, as it may have started: staff cancel it.
- **A work order that staff cancel** is planned again when the sales order is next amended, if it still takes as much.

A line for a variant that was not configured, or that has no bill of materials, has nothing planned. When something is refused, such as by a company that does not number its work orders, the event is tried again and then set aside with the reason, as any other is ([Events](../core/events.md)).

## How it is kept

- **One row for each configurable product**, in `effect_biz_configurable_products`, with its groups, rules, effects and operations as JSON. A unique index holds one for each product of a company.
- **One row for each configuration**, in `effect_biz_configurations`. A unique index holds the hash of its choices, so two people who choose the same at once share one variant.
- **The variant and its configuration** are saved in one transaction, and the bill and the routing in the next. If that one fails, configure the same again: it finishes what is missing.
