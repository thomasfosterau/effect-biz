/** The repositories of the catalogue: they check no policy or rule and record no event. */

import * as Attribute from "@thomasfosterau/effect-biz/catalogue/Attribute";
import * as Category from "@thomasfosterau/effect-biz/catalogue/Category";
import * as DiscountRule from "@thomasfosterau/effect-biz/catalogue/DiscountRule";
import * as PriceList from "@thomasfosterau/effect-biz/catalogue/PriceList";
import * as PriceListItem from "@thomasfosterau/effect-biz/catalogue/PriceListItem";
import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as SupplierProduct from "@thomasfosterau/effect-biz/catalogue/SupplierProduct";
import * as Unit from "@thomasfosterau/effect-biz/catalogue/Unit";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import * as LookupTable from "../../internal/lookupTable.js";
import * as Repository from "../../Repository.js";
import * as Lookups from "./lookups.js";
import * as Internal from "./tables.js";

const make = Effect.fnUntraced(function* () {
  const tables = yield* Internal.tables;
  const units = yield* Repository.make({
    table: tables.units,
    entity: Entity.make(Unit.ENTITY, Unit.Unit),
    filterable: { code: "text", name: "text", category: "text" },
    searchable: ["name"],
  });
  const categories = yield* Repository.make({
    table: tables.categories,
    entity: Entity.make(Category.ENTITY, Category.Category),
    filterable: { name: "text" },
    searchable: ["name"],
  });
  const attributes = yield* Repository.make({
    table: tables.attributes,
    entity: Entity.make(Attribute.ENTITY, Attribute.Attribute),
    filterable: { name: "text" },
    searchable: ["name"],
  });
  const lookups = yield* LookupTable.make(tables.lookups, "product_id");
  const products = yield* Repository.make({
    table: tables.products,
    entity: Entity.make(Product.ENTITY, Product.Product),
    filterable: {
      name: "text",
      kind: "text",
      status: "text",
      isSellable: "boolean",
      isPurchasable: "boolean",
      isManufacturable: "boolean",
    },
    alongside: (product, tenantId) =>
      lookups.write(product.id, tenantId, Lookups.lookupsOf(product)),
  });
  const supplierProducts = yield* Repository.make({
    table: tables.supplierProducts,
    entity: Entity.make(SupplierProduct.ENTITY, SupplierProduct.SupplierProduct),
    filterable: {
      supplierId: "id",
      productId: "id",
      variantId: "id",
      isPreferred: "boolean",
      priority: "number",
    },
  });
  const priceLists = yield* Repository.make({
    table: tables.priceLists,
    entity: Entity.make(PriceList.ENTITY, PriceList.PriceList),
    filterable: {
      companyId: "id",
      name: "text",
      currency: "text",
      isTaxInclusive: "boolean",
      priority: "number",
    },
    searchable: ["name"],
  });
  const priceListItems = yield* Repository.make({
    table: tables.priceListItems,
    entity: Entity.make(PriceListItem.ENTITY, PriceListItem.PriceListItem),
    filterable: { priceListId: "id", targetKind: "text", targetId: "text", unit: "text" },
  });
  const discountRules = yield* Repository.make({
    table: tables.discountRules,
    entity: Entity.make(DiscountRule.ENTITY, DiscountRule.DiscountRule),
    filterable: {
      companyId: "id",
      name: "text",
      level: "text",
      isStackable: "boolean",
      priority: "number",
    },
    searchable: ["name"],
  });

  return {
    units,
    categories,
    attributes,
    products: {
      ...products,
      find: (query: Product.ProductQuery, request: Page.Request = {}) =>
        Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
          products.findWhere(Struct.omit(query, ["search"]), request, [
            ...Array.map(Lookups.conditionsOf(query), (each) => lookups.withAny(tenantId, each)),
            ...Array.map(Option.toArray(LookupTable.searchOf(query)), (text) =>
              lookups.containing(tenantId, "text", text),
            ),
          ]),
        ),
    },
    supplierProducts,
    priceLists,
    priceListItems,
    discountRules,
  };
});

type Repositories = Effect.Success<ReturnType<typeof make>>;

/** The repositories of the catalogue over the host's database, by what they keep. */
export class CatalogueStores extends Context.Service<CatalogueStores, Repositories>()(
  "@effect-biz/orm/catalogue/internal/stores/CatalogueStores",
) {
  /** All of them, made once for whatever shares this layer. */
  static readonly layer = Layer.effect(CatalogueStores, make());

  /** Gives them to an effect that is not a layer. */
  static readonly provide = Effect.provideServiceEffect(CatalogueStores, make());

  /** One of them. */
  static readonly from = <K extends keyof Repositories>(
    key: K,
  ): Effect.Effect<Repositories[K], never, CatalogueStores> =>
    Effect.map(Effect.service(CatalogueStores), (stores) => stores[key]);
}

/** What the host gives once an effect that asks for `R` has the stores. */
export type WithoutCatalogue<R> =
  | Exclude<R, CatalogueStores>
  | Layer.Services<typeof CatalogueStores.layer>;
