/**
 * The catalogue's services over JSON:API, a group for each part of it, so
 * that a host serves the parts it uses.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the package does.
 *
 * See {@link pricingHandlers} for an example.
 *
 * @module
 */

import * as Api from "../Api.js";
import * as JsonApi from "../JsonApi.js";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";
import * as Internal from "./internal/api.js";
import * as Attribute from "./Attribute.js";
import * as Category from "./Category.js";
import * as DiscountRule from "./DiscountRule.js";
import * as PriceList from "./PriceList.js";
import * as PriceListItem from "./PriceListItem.js";
import * as Product from "./Product.js";
import * as SupplierProduct from "./SupplierProduct.js";
import * as Unit from "./Unit.js";
import type * as Attributes from "./Attributes.js";
import type * as Categories from "./Categories.js";
import type * as DiscountRules from "./DiscountRules.js";
import type * as Kits from "./Kits.js";
import type * as PriceListItems from "./PriceListItems.js";
import type * as PriceLists from "./PriceLists.js";
import type * as Pricing from "./Pricing.js";
import type * as Products from "./Products.js";
import type * as SupplierProducts from "./SupplierProducts.js";
import type * as Units from "./Units.js";
import * as Groups from "./internal/httpGroups.js";
import * as Requests from "./internal/requests.js";

export { CatalogueGroup, PricingGroup, SupplierProductGroup } from "./internal/httpGroups.js";

const unitOf = (unit: Unit.Unit) => ({
  type: "units" as const,
  id: unit.id,
  attributes: Struct.omit(unit, ["id", "audit"]),
  meta: JsonApi.metaOf(unit),
});

const categoryOf = (category: Category.Category) => ({
  type: "product-categories" as const,
  id: category.id,
  attributes: Struct.omit(category, ["id", "audit"]),
  meta: JsonApi.metaOf(category),
});

const attributeOf = (attribute: Attribute.Attribute) => ({
  type: "product-attributes" as const,
  id: attribute.id,
  attributes: Struct.omit(attribute, ["id", "audit"]),
  meta: JsonApi.metaOf(attribute),
});

const productOf = (product: Product.Product) => ({
  type: "products" as const,
  id: product.id,
  attributes: Struct.omit(product, ["id", "audit"]),
  meta: JsonApi.metaOf(product),
});

const supplierProductOf = (supplierProduct: SupplierProduct.SupplierProduct) => ({
  type: "supplier-products" as const,
  id: supplierProduct.id,
  attributes: Struct.omit(supplierProduct, ["id", "audit"]),
  meta: JsonApi.metaOf(supplierProduct),
});

const priceListOf = (priceList: PriceList.PriceList) => ({
  type: "price-lists" as const,
  id: priceList.id,
  attributes: Struct.omit(priceList, ["id", "audit"]),
  meta: JsonApi.metaOf(priceList),
});

const priceListItemOf = (priceListItem: PriceListItem.PriceListItem) => ({
  type: "price-list-items" as const,
  id: priceListItem.id,
  attributes: Struct.omit(priceListItem, ["id", "audit"]),
  meta: JsonApi.metaOf(priceListItem),
});

const discountRuleOf = (discountRule: DiscountRule.DiscountRule) => ({
  type: "discount-rules" as const,
  id: discountRule.id,
  attributes: Struct.omit(discountRule, ["id", "audit"]),
  meta: JsonApi.metaOf(discountRule),
});

const unitDocument = Effect.map((unit: Unit.Unit) => Handlers.data(unitOf(unit)));
const categoryDocument = Effect.map((category: Category.Category) =>
  Handlers.data(categoryOf(category)),
);
const attributeDocument = Effect.map((attribute: Attribute.Attribute) =>
  Handlers.data(attributeOf(attribute)),
);
const productDocument = Effect.map((product: Product.Product) => Handlers.data(productOf(product)));
const supplierProductDocument = Effect.map((supplierProduct: SupplierProduct.SupplierProduct) =>
  Handlers.data(supplierProductOf(supplierProduct)),
);
const priceListDocument = Effect.map((priceList: PriceList.PriceList) =>
  Handlers.data(priceListOf(priceList)),
);
const priceListItemDocument = Effect.map((priceListItem: PriceListItem.PriceListItem) =>
  Handlers.data(priceListItemOf(priceListItem)),
);
const discountRuleDocument = Effect.map((discountRule: DiscountRule.DiscountRule) =>
  Handlers.data(discountRuleOf(discountRule)),
);

/** The handlers of {@link CatalogueGroup}, over `Units`, `Categories`, `Attributes`, `Products` and `Kits`. */
export const catalogueHandlers: JsonApi.HandlersOf<
  typeof Groups.CatalogueGroup,
  | Units.Units
  | Categories.Categories
  | Attributes.Attributes
  | Products.Products
  | Kits.Kits
  | Api.CallerServices
> = {
  "unit.create": ({ payload }) =>
    Internal.withUnits((units) => units.create(payload.data.attributes)).pipe(unitDocument),
  "unit.get": ({ params }) =>
    Internal.withUnits((units) => units.get(params.id)).pipe(unitDocument),
  "unit.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Requests.ListUnits, query);
      const page = yield* Internal.withUnits((units) => units.find(request.query, request.page));

      return JsonApi.collectionOf(
        page,
        unitOf,
        "/units",
        JsonApiQuery.canonicalPairs(Groups.unitsQuery)(query),
      );
    }),
  "unit.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withUnits((units) => units.update(params.id, data.attributes, data.meta.version)),
    ).pipe(unitDocument),
  "unit.archive": ({ params, payload: { meta } }) =>
    Internal.withUnits((units) => units.archive(params.id, meta.version)).pipe(unitDocument),
  "unit.restore": ({ params, payload: { meta } }) =>
    Internal.withUnits((units) => units.restore(params.id, meta.version)).pipe(unitDocument),
  "unit.all": () =>
    Effect.map(
      Internal.withUnits((units) => units.all),
      (units) => ({ meta: { units } }),
    ),
  "unit.convert": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withUnits((units) => units.convert(meta.quantity, meta.to, meta.options)),
      (quantity) => ({ meta: { quantity } }),
    ),
  "category.create": ({ payload }) =>
    Internal.withCategories((categories) => categories.create(payload.data.attributes)).pipe(
      categoryDocument,
    ),
  "category.get": ({ params }) =>
    Internal.withCategories((categories) => categories.get(params.id)).pipe(categoryDocument),
  "category.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Requests.ListCategories, query);
      const page = yield* Internal.withCategories((categories) =>
        categories.find(request.query, request.page),
      );

      return JsonApi.collectionOf(
        page,
        categoryOf,
        "/product-categories",
        JsonApiQuery.canonicalPairs(Groups.categoriesQuery)(query),
      );
    }),
  "category.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withCategories((categories) =>
        categories.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(categoryDocument),
  "category.archive": ({ params, payload: { meta } }) =>
    Internal.withCategories((categories) => categories.archive(params.id, meta.version)).pipe(
      categoryDocument,
    ),
  "category.restore": ({ params, payload: { meta } }) =>
    Internal.withCategories((categories) => categories.restore(params.id, meta.version)).pipe(
      categoryDocument,
    ),
  "attribute.create": ({ payload }) =>
    Internal.withAttributes((attributes) => attributes.create(payload.data.attributes)).pipe(
      attributeDocument,
    ),
  "attribute.get": ({ params }) =>
    Internal.withAttributes((attributes) => attributes.get(params.id)).pipe(attributeDocument),
  "attribute.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Requests.ListAttributes, query);
      const page = yield* Internal.withAttributes((attributes) =>
        attributes.find(request.query, request.page),
      );

      return JsonApi.collectionOf(
        page,
        attributeOf,
        "/product-attributes",
        JsonApiQuery.canonicalPairs(Groups.attributesQuery)(query),
      );
    }),
  "attribute.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withAttributes((attributes) =>
        attributes.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(attributeDocument),
  "attribute.archive": ({ params, payload: { meta } }) =>
    Internal.withAttributes((attributes) => attributes.archive(params.id, meta.version)).pipe(
      attributeDocument,
    ),
  "attribute.restore": ({ params, payload: { meta } }) =>
    Internal.withAttributes((attributes) => attributes.restore(params.id, meta.version)).pipe(
      attributeDocument,
    ),
  "product.create": ({ payload }) =>
    Internal.withProducts((products) => products.create(payload.data.attributes)).pipe(
      productDocument,
    ),
  "product.get": ({ params }) =>
    Internal.withProducts((products) => products.get(params.id)).pipe(productDocument),
  "product.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Requests.ListProducts, query);
      const page = yield* Internal.findProducts({
        ...request,
        holding: {
          ...Struct.pick(query, ["within"]),
          ...(query.sku !== undefined && { skus: [query.sku] }),
          ...(query.barcode !== undefined && { barcodes: [query.barcode] }),
        },
      });

      return JsonApi.collectionOf(
        page,
        productOf,
        "/products",
        JsonApiQuery.canonicalPairs(Groups.productsQuery)(query),
      );
    }),
  "product.search": ({ payload }) =>
    Effect.map(Internal.findProducts(payload.meta), ({ items, nextCursor }) => ({
      ...Handlers.collection(Array.map(items, productOf)),
      meta: { nextCursor },
    })),
  "product.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withProducts((products) =>
        products.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(productDocument),
  "product.generate-variants": ({ params, payload: { meta } }) =>
    Internal.withProducts((products) =>
      products.generateVariants(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(productDocument),
  "product.add-configured": ({ params, payload: { meta } }) =>
    Internal.withProducts((products) =>
      products.addConfigured(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(productDocument),
  "product.update-variant": ({ params, payload: { meta } }) =>
    Internal.withProducts((products) =>
      products.updateVariant(
        params.id,
        params.variantId,
        Struct.omit(meta, ["version"]),
        meta.version,
      ),
    ).pipe(productDocument),
  "product.activate": ({ params, payload: { meta } }) =>
    Internal.withProducts((products) => products.activate(params.id, meta.version)).pipe(
      productDocument,
    ),
  "product.discontinue": ({ params, payload: { meta } }) =>
    Internal.withProducts((products) => products.discontinue(params.id, meta.version)).pipe(
      productDocument,
    ),
  "product.archive": ({ params, payload: { meta } }) =>
    Internal.withProducts((products) => products.archive(params.id, meta.version)).pipe(
      productDocument,
    ),
  "product.restore": ({ params, payload: { meta } }) =>
    Internal.withProducts((products) => products.restore(params.id, meta.version)).pipe(
      productDocument,
    ),
  "product.explode-kit": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withKits((kits) => kits.explode(meta)),
      (lines) => ({ meta: { lines } }),
    ),
  "product.kit-availability": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withKits((kits) => kits.available(meta.variantId, meta.selections)),
      (available) => ({ meta: { available } }),
    ),
};

/** The handlers of {@link SupplierProductGroup}, over `SupplierProducts`. */
export const supplierProductHandlers: JsonApi.HandlersOf<
  typeof Groups.SupplierProductGroup,
  SupplierProducts.SupplierProducts | Api.CallerServices
> = {
  "supplier-product.create": ({ payload }) =>
    Internal.withSupplierProducts((supplierProducts) =>
      supplierProducts.create(payload.data.attributes),
    ).pipe(supplierProductDocument),
  "supplier-product.get": ({ params }) =>
    Internal.withSupplierProducts((supplierProducts) => supplierProducts.get(params.id)).pipe(
      supplierProductDocument,
    ),
  "supplier-product.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Requests.ListSupplierProducts, query);
      const page = yield* Internal.withSupplierProducts((supplierProducts) =>
        supplierProducts.find(request.query, request.page),
      );

      return JsonApi.collectionOf(
        page,
        supplierProductOf,
        "/supplier-products",
        JsonApiQuery.canonicalPairs(Groups.supplierProductsQuery)(query),
      );
    }),
  "supplier-product.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withSupplierProducts((supplierProducts) =>
        supplierProducts.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(supplierProductDocument),
  "supplier-product.archive": ({ params, payload: { meta } }) =>
    Internal.withSupplierProducts((supplierProducts) =>
      supplierProducts.archive(params.id, meta.version),
    ).pipe(supplierProductDocument),
  "supplier-product.restore": ({ params, payload: { meta } }) =>
    Internal.withSupplierProducts((supplierProducts) =>
      supplierProducts.restore(params.id, meta.version),
    ).pipe(supplierProductDocument),
  "supplier-product.for-variant": ({ params }) =>
    Effect.map(
      Internal.withSupplierProducts((supplierProducts) => supplierProducts.forVariant(params.id)),
      (terms) => Handlers.collection(Array.map(terms, supplierProductOf)),
    ),
  "supplier-product.offers": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withSupplierProducts((supplierProducts) => supplierProducts.offers(meta)),
      (offers) => ({ meta: { offers } }),
    ),
};

/**
 * The handlers of {@link PricingGroup}, over `PriceLists`, `PriceListItems`, `DiscountRules` and `Pricing`. The host implements
 * the group in its own API with them, as it does each group here with its own.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as CatalogueHttpApi from "@thomasfosterau/effect-biz/catalogue/HttpApi";
 *
 * // The host's API: its other groups, then the parts of the catalogue it uses.
 * const HostApi = HttpApi.make("host").add(CatalogueHttpApi.PricingGroup);
 *
 * // Give it the pricing services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const PricingLive = HttpApiBuilder.group(HostApi, "pricing", (handlers) =>
 *   handlers.handleAll(CatalogueHttpApi.pricingHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/pricing/quote"]?.post?.operationId); // "pricing.quote"
 * ```
 */
export const pricingHandlers: JsonApi.HandlersOf<
  typeof Groups.PricingGroup,
  | PriceLists.PriceLists
  | PriceListItems.PriceListItems
  | DiscountRules.DiscountRules
  | Pricing.Pricing
  | Api.CallerServices
> = {
  "price-list.create": ({ payload }) =>
    Internal.withPriceLists((priceLists) => priceLists.create(payload.data.attributes)).pipe(
      priceListDocument,
    ),
  "price-list.get": ({ params }) =>
    Internal.withPriceLists((priceLists) => priceLists.get(params.id)).pipe(priceListDocument),
  "price-list.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Requests.ListPriceLists, query);
      const page = yield* Internal.withPriceLists((priceLists) =>
        priceLists.find(request.query, request.page),
      );

      return JsonApi.collectionOf(
        page,
        priceListOf,
        "/price-lists",
        JsonApiQuery.canonicalPairs(Groups.priceListsQuery)(query),
      );
    }),
  "price-list.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withPriceLists((priceLists) =>
        priceLists.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(priceListDocument),
  "price-list.archive": ({ params, payload: { meta } }) =>
    Internal.withPriceLists((priceLists) => priceLists.archive(params.id, meta.version)).pipe(
      priceListDocument,
    ),
  "price-list.restore": ({ params, payload: { meta } }) =>
    Internal.withPriceLists((priceLists) => priceLists.restore(params.id, meta.version)).pipe(
      priceListDocument,
    ),
  "price-list-item.create": ({ payload }) =>
    Internal.withPriceListItems((priceListItems) =>
      priceListItems.create(payload.data.attributes),
    ).pipe(priceListItemDocument),
  "price-list-item.get": ({ params }) =>
    Internal.withPriceListItems((priceListItems) => priceListItems.get(params.id)).pipe(
      priceListItemDocument,
    ),
  "price-list-item.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Requests.ListPriceListItems, query);
      const page = yield* Internal.withPriceListItems((priceListItems) =>
        priceListItems.find(request.query, request.page),
      );

      return JsonApi.collectionOf(
        page,
        priceListItemOf,
        "/price-list-items",
        JsonApiQuery.canonicalPairs(Groups.priceListItemsQuery)(query),
      );
    }),
  "price-list-item.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withPriceListItems((priceListItems) =>
        priceListItems.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(priceListItemDocument),
  "price-list-item.archive": ({ params, payload: { meta } }) =>
    Internal.withPriceListItems((priceListItems) =>
      priceListItems.archive(params.id, meta.version),
    ).pipe(priceListItemDocument),
  "price-list-item.restore": ({ params, payload: { meta } }) =>
    Internal.withPriceListItems((priceListItems) =>
      priceListItems.restore(params.id, meta.version),
    ).pipe(priceListItemDocument),
  "discount-rule.create": ({ payload }) =>
    Internal.withDiscountRules((discountRules) =>
      discountRules.create(payload.data.attributes),
    ).pipe(discountRuleDocument),
  "discount-rule.get": ({ params }) =>
    Internal.withDiscountRules((discountRules) => discountRules.get(params.id)).pipe(
      discountRuleDocument,
    ),
  "discount-rule.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Requests.ListDiscountRules, query);
      const page = yield* Internal.withDiscountRules((discountRules) =>
        discountRules.find(request.query, request.page),
      );

      return JsonApi.collectionOf(
        page,
        discountRuleOf,
        "/discount-rules",
        JsonApiQuery.canonicalPairs(Groups.discountRulesQuery)(query),
      );
    }),
  "discount-rule.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withDiscountRules((discountRules) =>
        discountRules.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(discountRuleDocument),
  "discount-rule.archive": ({ params, payload: { meta } }) =>
    Internal.withDiscountRules((discountRules) =>
      discountRules.archive(params.id, meta.version),
    ).pipe(discountRuleDocument),
  "discount-rule.restore": ({ params, payload: { meta } }) =>
    Internal.withDiscountRules((discountRules) =>
      discountRules.restore(params.id, meta.version),
    ).pipe(discountRuleDocument),
  quote: ({ payload: { meta } }) =>
    Effect.map(
      Internal.withPricing((pricing) => pricing.quote(meta)),
      (quote) => ({ meta: quote }),
    ),
};
