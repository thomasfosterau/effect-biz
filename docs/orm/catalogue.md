# The catalogue, in your database

`@thomasfosterau/effect-biz-orm/catalogue/Catalogue` is a provider of [the catalogue](../catalogue/README.md): it keeps each tenant's units, products, suppliers' terms, price lists and discount rules in Postgres, SQLite or Cloudflare D1, and prices from them.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package that the catalogue needs.

## Example

`Catalogue.layer` provides every service, over the tables that `Catalogue.module` makes. It takes how prices are rounded. The program is the [guide to pricing](../catalogue/pricing.md#a-quote)'s own, which knows nothing of either:

```ts
import { Effect, Layer } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as DiscountRules from "@thomasfosterau/effect-biz/catalogue/DiscountRules";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Quote from "@thomasfosterau/effect-biz/catalogue/Quote";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as Catalogue from "@thomasfosterau/effect-biz-orm/catalogue/Catalogue";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";

const EA = Quantity.UnitCode.make("EA");
const AUD = Currency.make("AUD");
const aud = (amount: string) => Money.make(Decimal.make(amount), AUD);
const percent = (value: string) => new Percentage.Percentage({ value: Decimal.make(value) });

const program = Effect.gen(function* () {
  const products = yield* Products.Products;
  const lists = yield* PriceLists.PriceLists;
  const items = yield* PriceListItems.PriceListItems;
  const rules = yield* DiscountRules.DiscountRules;
  const pricing = yield* Pricing.Pricing;

  const mug = yield* products.create({ name: "Mug", kind: "stocked", baseUnit: EA });
  yield* products.activate(mug.id);

  const retail = yield* lists.create({ name: "Retail", currency: AUD, isTaxInclusive: false });
  yield* items.create({
    priceListId: retail.id,
    targetKind: "product",
    targetId: mug.id,
    unit: EA,
    breaks: [
      { from: Decimal.make("0"), pricing: { _tag: "Fixed", price: aud("10") } },
      { from: Decimal.make("10"), pricing: { _tag: "Fixed", price: aud("9") } },
    ],
  });
  yield* rules.create({
    name: "Winter sale",
    level: "line",
    effect: { _tag: "Percentage", percentage: percent("20") },
    isStackable: true,
  });

  const { lines } = yield* pricing.quote({
    currency: AUD,
    on: CalendarDate.CalendarDate.make("2026-07-15"),
    lines: [
      {
        variantId: mug.variants[0].id,
        quantity: new Quantity.Quantity({ amount: Decimal.make("12"), unit: EA }),
      },
    ],
  });
  return lines.map(Quote.explain).join("\n");
});

// The tables.
const migrate = Migrator.run([Foundation.module, PartyDirectory.module, Catalogue.module]);

const layer = Catalogue.layer({ rounding: "half-from-zero" }).pipe(
  Layer.provide(PartyDirectory.layer),
  Layer.provide([
    ProductCosts.layerNone, // or `SupplierCosts.layer`, below
    InventoryUsage.layerNone,
    ExchangeRate.layer([]),
    Extension.layerEmpty,
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer()))),
  Layer.provideMerge(SqlCompanies.layer),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(Layer.merge(Id.layer, Localisation.layerDefault)),
);

Effect.runPromise(
  Effect.andThen(migrate, program).pipe(
    Effect.provide(layer),
    Tenancy.withCompany(Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac")),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log);
// Retail is for everyone
// Retail: 9 AUD a EA, for 10 EA or more
// Winter sale: 20% off, which is 21.6 AUD
```

Run the migrations with those of the host's other modules, before anything uses the catalogue ([Migrations](../sql/migrations.md)). It reads [parties](party.md) and their profiles through their services, [as a system principal](reading-others.md): allow `catalogue.look-up` `party:read` and `customer-profile:read`, which `Catalogue.lookUp` lists.

## What a product costs

A price that is a cost and a markup asks the host's `ProductCosts`. `SupplierCosts.layer` answers it from the terms of the supplier to turn to first, in the same database:

```ts
import { Layer } from "effect";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as SupplierCosts from "@thomasfosterau/effect-biz-orm/catalogue/SupplierCosts";

// A supplier's price is for their unit, so what one costs is rounded.
export const costs = SupplierCosts.layer(
  new Rounding.RoundingPolicy({ mode: "half-even", scale: 6 }),
);

console.log(Layer.isLayer(costs)); // true
```

With [inventory](inventory.md) in the same database, its `CatalogueLink.layerCosts` answers with what the stock cost instead, and `CatalogueLink.layerUsage` says what stock there is.

## Subscribers

Give these to the host's [`Dispatcher`](../core/events.md):

```ts
import { Effect } from "effect";
import * as AudienceSubscriber from "@thomasfosterau/effect-biz-orm/catalogue/AudienceSubscriber";
import * as SupplierProductSubscriber from "@thomasfosterau/effect-biz-orm/catalogue/SupplierProductSubscriber";

export const subscribers = Effect.all([
  // When parties are merged, price lists and rules, and suppliers' terms, name the survivor.
  AudienceSubscriber.repointMerged,
  SupplierProductSubscriber.repointMerged,
  // A product that is discontinued is bought no more, so its suppliers' terms are archived.
  SupplierProductSubscriber.archiveDiscontinued,
]);

console.log(Effect.isEffect(subscribers)); // true
```

## How it is kept

| Table (with the prefix `effect_biz_`) | Holds |
| --- | --- |
| `units` | One row for each unit a tenant added. The standard units are in the code. |
| `product_categories`, `product_attributes` | One row for each. An attribute's values are a JSON column. |
| `products` | One row for each product, with its variants, packs and kit as JSON. |
| `product_lookups` | What products are found by that is in no column: SKUs, barcodes, variants, options, components, categories and text. |
| `supplier_products` | One row for each supplier's terms, with the prices as JSON. |
| `price_lists`, `price_list_items`, `discount_rules` | One row for each, with an item's prices by quantity as JSON. |

A product's lookups are written in the same transaction as it is. An index makes each SKU, barcode and unit code one thing's alone, so of two commands that take one at once, the second is refused. A `find` that filters or sorts by any field but those that `Catalogue.layer`'s documentation names is a `ValidationError`.

Two changes made at once can still leave a cycle in the category tree, or in kits, as each is checked against what is stored. Reading one ends all the same: a category's path stops where it repeats, and a kit's explosion is refused with `catalogue.kit-cycle`.
