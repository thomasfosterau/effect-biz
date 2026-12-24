# @thomasfosterau/effect-biz-catalogue

**Disclaimer:** This is an experiment. Don't use it in production.

**Not published yet.** The package is `"private": true` until its npm bootstrap and trusted publisher exist; removing `private` (with its first changeset) is the owner's step ([PUBLISHING.md](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/PUBLISHING.md#a-new-package)).

The catalogue of the effect-biz package family: what a business sells and buys, and for how much. A product comes in variants, each with its SKU and barcodes, and is counted in units that convert exactly. A kit is several products sold as one. Suppliers' terms say what each charges and how they sell it. Price lists and discount rules answer what a customer pays on a day, and why.

## Install

```sh
pnpm add effect @thomasfosterau/effect-biz @thomasfosterau/effect-biz-party @thomasfosterau/effect-biz-catalogue @thomasfosterau/effect-auth
```

`effect` (`^4.2.0`) and `@thomasfosterau/effect-auth` (`>=0.13.0 <0.21.0`) are peers. Every command and read is authorised by effect-auth's `Authorizer`.

The guides have complete examples: [units of measure](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/catalogue/units.md), [products and kits](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/catalogue/products.md), [suppliers' terms](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/catalogue/suppliers.md), [price lists and pricing](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/catalogue/pricing.md), [storage and web APIs](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/catalogue/storage-and-apis.md).

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./Units` | The `Units` service: adding units, `all` and `convert`; its action catalogue and `layer`. |
| `./Unit` | The `Unit` entity, the `standard` units, and `convert` itself. |
| `./Categories`, `./Attributes` | The services for the category tree, and for what variants differ in. |
| `./Category`, `./Attribute` | Their entities and the commands' inputs. |
| `./Products` | The `Products` service: `create`, `update`, `generateVariants`, `updateVariant`, `activate`, `discontinue` and the reads; its action catalogue and `layer`. |
| `./Product` | The `Product` entity, its variants and kit, and the commands' inputs. |
| `./Barcode` | Barcodes, and the check digit of a GTIN. |
| `./Kits` | The `Kits` service: `explode` and `available`. |
| `./Kit` | What a kit is exploded with and into. |
| `./InventoryUsage` | The port that answers what stock there is. |
| `./SupplierProducts` | The `SupplierProducts` service: suppliers' terms, `forVariant` and `offers`; its action catalogue and `layer`. |
| `./SupplierProduct` | The `SupplierProduct` entity, its prices, and `offerOf`. |
| `./PriceLists`, `./PriceListItems`, `./DiscountRules` | The services for price lists, what is on them, and discounts. |
| `./PriceList`, `./PriceListItem`, `./DiscountRule` | Their entities and the commands' inputs. |
| `./Audience`, `./Validity` | Whom a price list or a rule is for, and the days it holds. |
| `./Pricing` | The `Pricing` service: `quote`; its action catalogue and `layer`. |
| `./Quote` | What a quote is asked for with and answers, and `explain`. |
| `./ProductCosts` | The port that answers what a product costs. |
| `./SupplierProductSubscriber`, `./AudienceSubscriber` | The subscribers that follow a merge of parties, and a product's end. |
| `./AttributeEvent`, `./CategoryEvent`, `./DiscountRuleEvent`, `./PriceListEvent`, `./PriceListItemEvent`, `./ProductEvent`, `./SupplierProductEvent`, `./UnitEvent` | The domain events the commands record. |
| `./AttributeRepository`, `./CategoryRepository`, `./DiscountRuleRepository`, `./PriceListItemRepository`, `./PriceListRepository`, `./ProductRepository`, `./SupplierProductRepository`, `./UnitRepository` | The persistence ports, each with a `layerMemory`. |
| `./Sql` | Every repository over Postgres, SQLite and Cloudflare D1: the tables' migrations (`module`) and `layer`. |
| `./HttpApi` | The services over JSON:API, a group for each part. Needs `@thomasfosterau/effect-jsonapi`. |
| `./Rpc` | The services over `effect/rpc`, a group for each part. |

## Links

- [effect-biz](https://github.com/thomasfosterau/effect-biz): the package family, its roadmap and the core's conventions.

## License

MIT © Thomas Foster
