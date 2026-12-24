# Storing the catalogue and serving it

The catalogue's repositories have a layer over a database, and its services have two web surfaces. Use either without the other.

## Storing it in a database (`./Sql`)

`Sql.layer` provides every repository of the package over Postgres, SQLite or Cloudflare D1, in place of each one's `layerMemory`. Create the tables with the SQL package's [migrator](../sql/migrations.md):

```ts
import { Effect, Layer } from "effect";
import * as CatalogueSql from "@thomasfosterau/effect-biz-catalogue/Sql";
import * as PartySql from "@thomasfosterau/effect-biz-party/Sql";
import * as Foundation from "@thomasfosterau/effect-biz-sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-sql/Migrator";
import * as SqlOutbox from "@thomasfosterau/effect-biz-sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-sql/Testing";

// Everything the catalogue needs of the database: give it to `Products.layer` and the others.
const stores = Layer.mergeAll(CatalogueSql.layer, PartySql.layer, SqlOutbox.layer()).pipe(
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
);

const migrate = Migrator.run([Foundation.module, PartySql.module, CatalogueSql.module]);

Effect.runPromise(migrate.pipe(Effect.provide(stores))).then((applied) =>
  console.log(applied.length > 0),
); // true
```

| Table (with the prefix `effect_biz_`) | Holds |
| --- | --- |
| `units` | One row for each unit a tenant added. The standard units are in the code. |
| `product_categories`, `product_attributes` | One row for each. An attribute's values are a JSON column. |
| `products` | One row for each product, with its variants, packs and kit as JSON. |
| `product_lookups` | What products are found by that is in no column: SKUs, barcodes, variants, options, components, categories and text. |
| `supplier_products` | One row for each supplier's terms, with the prices as JSON. |
| `price_lists`, `price_list_items`, `discount_rules` | One row for each, with an item's prices by quantity as JSON. |

A product's lookups are written in the same transaction as it is. An index makes each SKU, barcode and unit code one thing's alone, so of two commands that take one at once, the second is refused. A `find` that filters or sorts by any field but those each repository names is a `ValidationError`.

Two changes made at once can still leave a cycle in the category tree, or in kits, as each is checked against what is stored. Reading one ends all the same: a category's path stops where it repeats, and a kit's explosion is refused with `catalogue.kit-cycle`.

## Web APIs (`./HttpApi` and `./Rpc`)

The services are served over [JSON:API and RPC](../core/api.md), a group for each part, so a host adds only the ones it uses:

| HTTP group and handlers | RPC group and layer | RPC prefix | Serves |
| --- | --- | --- | --- |
| `CatalogueGroup`, `catalogueHandlers` | `CatalogueRpcs`, `layerCatalogue` | `catalogue.` | `Units`, `Categories`, `Attributes`, `Products` and `Kits` |
| `SupplierProductGroup`, `supplierProductHandlers` | `SupplierProductRpcs`, `layerSupplierProducts` | `supplier-products.` | `SupplierProducts` |
| `PricingGroup`, `pricingHandlers` | `PricingRpcs`, `layerPricing` | `pricing.` | `PriceLists`, `PriceListItems`, `DiscountRules` and `Pricing` |

`./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer.

```ts
import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
import * as CatalogueHttpApi from "@thomasfosterau/effect-biz-catalogue/HttpApi";

// The host's API, with the parts of the catalogue it uses among its groups.
const HostApi = HttpApi.make("host")
  .add(CatalogueHttpApi.CatalogueGroup)
  .add(CatalogueHttpApi.PricingGroup);

export const CatalogueLive = HttpApiBuilder.group(HostApi, "catalogue", (handlers) =>
  handlers.handleAll(CatalogueHttpApi.catalogueHandlers),
);
export const PricingLive = HttpApiBuilder.group(HostApi, "pricing", (handlers) =>
  handlers.handleAll(CatalogueHttpApi.pricingHandlers),
);

console.log("/pricing/quote" in OpenApi.fromApi(HostApi).paths); // true
```

[The CRM's guide](../crm/storage-and-apis.md#web-apis-httpapi-and-rpc) has a complete host, with its caller and its services.

- **Finding a product.** `GET /products` takes `sku`, `barcode`, `within` (a category and all beneath it) and `searchText`, beside `filter`. `POST /products/search` takes several of each, and options and components too.
- **A quote** is `POST /pricing/quote`, with its lines in `meta`. Its `steps` are for staff: leave them out of what you send a customer.
- **Versions.** A command that changes something stored needs `meta.version`.
- **Retries.** Whatever makes something new takes an `Idempotency-Key`, so provide `JsonApi.layerIdempotency` with a store that lasts.
- **A public shop** should not serve `SupplierProductGroup`: it says what the business pays.
