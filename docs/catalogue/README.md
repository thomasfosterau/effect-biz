# The catalogue

The catalogue of effect-biz: what a business sells and buys, and for how much. A product comes in variants, each with its SKU and barcodes, and is counted in units that convert exactly. A kit is several products sold as one. Suppliers' terms say what each charges and how they sell it. Price lists and discount rules answer what a customer pays on a day, and why.

Every command and read is authorised by effect-auth's `Authorizer`. Install `@thomasfosterau/effect-auth`, an optional peer of the package.

The guides have complete examples: [units of measure](units.md), [products and kits](products.md), [suppliers' terms](suppliers.md), [price lists and pricing](pricing.md), [web APIs](apis.md).

It says nothing of who keeps the records. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/catalogue.md) runs an example.
- **Somewhere else.** Each service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./catalogue/Units` | The `Units` service: adding units, `all` and `convert`; its action catalogue, and `make` for a provider. |
| `./catalogue/Unit` | The `Unit` entity, the `standard` units, and `convert` itself. |
| `./catalogue/Categories`, `./catalogue/Attributes` | The services for the category tree, and for what variants differ in. |
| `./catalogue/Category`, `./catalogue/Attribute` | Their entities and the commands' inputs. |
| `./catalogue/Products` | The `Products` service: `create`, `update`, `generateVariants`, `updateVariant`, `activate`, `discontinue` and the reads; its action catalogue, and `make` for a provider. |
| `./catalogue/Product` | The `Product` entity, its variants and kit, and the commands' inputs. |
| `./catalogue/Barcode` | Barcodes, and the check digit of a GTIN. |
| `./catalogue/Kits` | The `Kits` service: `explode` and `available`. |
| `./catalogue/Kit` | What a kit is exploded with and into. |
| `./catalogue/InventoryUsage` | The port that answers what stock there is. |
| `./catalogue/SupplierProducts` | The `SupplierProducts` service: suppliers' terms, `forVariant` and `offers`; its action catalogue, and `make` for a provider. |
| `./catalogue/SupplierProduct` | The `SupplierProduct` entity, its prices, and `offerOf`. |
| `./catalogue/PriceLists`, `./catalogue/PriceListItems`, `./catalogue/DiscountRules` | The services for price lists, what is on them, and discounts. |
| `./catalogue/PriceList`, `./catalogue/PriceListItem`, `./catalogue/DiscountRule` | Their entities and the commands' inputs. |
| `./catalogue/Audience`, `./catalogue/Validity` | Whom a price list or a rule is for, and the days it holds. |
| `./catalogue/Pricing` | The `Pricing` service: `quote`; its action catalogue, and `make` for a provider. |
| `./catalogue/Quote` | What a quote is asked for with and answers, and `explain`. |
| `./catalogue/ConfiguredPrices` | The port that answers what the options of a configured variant add to its price. |
| `./catalogue/ProductCosts` | The port that answers what a product costs. |
| `./catalogue/AttributeEvent`, `./catalogue/CategoryEvent`, `./catalogue/DiscountRuleEvent`, `./catalogue/PriceListEvent`, `./catalogue/PriceListItemEvent`, `./catalogue/ProductEvent`, `./catalogue/SupplierProductEvent`, `./catalogue/UnitEvent` | The domain events the commands record. |
| `./catalogue/UnitImporter`, `./catalogue/CategoryImporter`, `./catalogue/AttributeImporter`, `./catalogue/ProductImporter`, `./catalogue/SupplierProductImporter`, `./catalogue/PriceListImporter` | Bring the catalogue in from files, for [imports](../imports/README.md#the-catalogue). |
| `./catalogue/HttpApi` | The services over JSON:API, a group for each part. Needs `@thomasfosterau/effect-jsonapi`. |
| `./catalogue/Rpc` | The services over `effect/rpc`, a group for each part. |
| `./catalogue/Client` | Typed clients of both, for browsers. Needs `@thomasfosterau/effect-jsonapi`. |
