/**
 * The catalogue's services over `effect/rpc`, a group for each part of it, so
 * that a host serves the parts it uses.
 *
 * See {@link layerPricing} for an example.
 *
 * @module
 */

import * as Internal from "./internal/api.js";
import * as Groups from "./internal/rpcGroups.js";

export { CatalogueRpcs, PricingRpcs, SupplierProductRpcs } from "./internal/rpcGroups.js";

/** The handlers of {@link CatalogueRpcs}, over `Units`, `Categories`, `Attributes`, `Products` and `Kits`. */
export const layerCatalogue = Groups.CatalogueRpcs.toLayer({
  "catalogue.unit.create": (input) => Internal.withUnits((units) => units.create(input)),
  "catalogue.unit.get": ({ id }) => Internal.withUnits((units) => units.get(id)),
  "catalogue.unit.list": ({ query, page }) =>
    Internal.withUnits((units) => units.find(query, page)),
  "catalogue.unit.update": ({ id, input, version: read }) =>
    Internal.withUnits((units) => units.update(id, input, read)),
  "catalogue.unit.archive": ({ id, version: read }) =>
    Internal.withUnits((units) => units.archive(id, read)),
  "catalogue.unit.restore": ({ id, version: read }) =>
    Internal.withUnits((units) => units.restore(id, read)),
  "catalogue.unit.all": () => Internal.withUnits((units) => units.all),
  "catalogue.unit.convert": ({ quantity, to, options }) =>
    Internal.withUnits((units) => units.convert(quantity, to, options)),
  "catalogue.category.create": (input) =>
    Internal.withCategories((categories) => categories.create(input)),
  "catalogue.category.get": ({ id }) => Internal.withCategories((categories) => categories.get(id)),
  "catalogue.category.list": ({ query, page }) =>
    Internal.withCategories((categories) => categories.find(query, page)),
  "catalogue.category.update": ({ id, input, version: read }) =>
    Internal.withCategories((categories) => categories.update(id, input, read)),
  "catalogue.category.archive": ({ id, version: read }) =>
    Internal.withCategories((categories) => categories.archive(id, read)),
  "catalogue.category.restore": ({ id, version: read }) =>
    Internal.withCategories((categories) => categories.restore(id, read)),
  "catalogue.attribute.create": (input) =>
    Internal.withAttributes((attributes) => attributes.create(input)),
  "catalogue.attribute.get": ({ id }) =>
    Internal.withAttributes((attributes) => attributes.get(id)),
  "catalogue.attribute.list": ({ query, page }) =>
    Internal.withAttributes((attributes) => attributes.find(query, page)),
  "catalogue.attribute.update": ({ id, input, version: read }) =>
    Internal.withAttributes((attributes) => attributes.update(id, input, read)),
  "catalogue.attribute.archive": ({ id, version: read }) =>
    Internal.withAttributes((attributes) => attributes.archive(id, read)),
  "catalogue.attribute.restore": ({ id, version: read }) =>
    Internal.withAttributes((attributes) => attributes.restore(id, read)),
  "catalogue.product.create": (input) =>
    Internal.withProducts((products) => products.create(input)),
  "catalogue.product.get": ({ id }) => Internal.withProducts((products) => products.get(id)),
  "catalogue.product.list": Internal.findProducts,
  "catalogue.product.update": ({ id, input, version: read }) =>
    Internal.withProducts((products) => products.update(id, input, read)),
  "catalogue.product.generate-variants": ({ id, input, version: read }) =>
    Internal.withProducts((products) => products.generateVariants(id, input, read)),
  "catalogue.product.add-configured": ({ id, input, version: read }) =>
    Internal.withProducts((products) => products.addConfigured(id, input, read)),
  "catalogue.product.update-variant": (payload) =>
    Internal.withProducts((products) =>
      products.updateVariant(payload.id, payload.variantId, payload.input, payload.version),
    ),
  "catalogue.product.activate": ({ id, version: read }) =>
    Internal.withProducts((products) => products.activate(id, read)),
  "catalogue.product.discontinue": ({ id, version: read }) =>
    Internal.withProducts((products) => products.discontinue(id, read)),
  "catalogue.product.archive": ({ id, version: read }) =>
    Internal.withProducts((products) => products.archive(id, read)),
  "catalogue.product.restore": ({ id, version: read }) =>
    Internal.withProducts((products) => products.restore(id, read)),
  "catalogue.product.explode-kit": (request) => Internal.withKits((kits) => kits.explode(request)),
  "catalogue.product.kit-availability": (request) =>
    Internal.withKits((kits) => kits.available(request.variantId, request.selections)),
});

/** The handlers of {@link SupplierProductRpcs}, over `SupplierProducts`. */
export const layerSupplierProducts = Groups.SupplierProductRpcs.toLayer({
  "supplier-products.supplier-product.create": (input) =>
    Internal.withSupplierProducts((supplierProducts) => supplierProducts.create(input)),
  "supplier-products.supplier-product.get": ({ id }) =>
    Internal.withSupplierProducts((supplierProducts) => supplierProducts.get(id)),
  "supplier-products.supplier-product.list": ({ query, page }) =>
    Internal.withSupplierProducts((supplierProducts) => supplierProducts.find(query, page)),
  "supplier-products.supplier-product.update": ({ id, input, version: read }) =>
    Internal.withSupplierProducts((supplierProducts) => supplierProducts.update(id, input, read)),
  "supplier-products.supplier-product.archive": ({ id, version: read }) =>
    Internal.withSupplierProducts((supplierProducts) => supplierProducts.archive(id, read)),
  "supplier-products.supplier-product.restore": ({ id, version: read }) =>
    Internal.withSupplierProducts((supplierProducts) => supplierProducts.restore(id, read)),
  "supplier-products.supplier-product.for-variant": (payload) =>
    Internal.withSupplierProducts((supplierProducts) =>
      supplierProducts.forVariant(payload.variantId),
    ),
  "supplier-products.supplier-product.offers": (request) =>
    Internal.withSupplierProducts((supplierProducts) => supplierProducts.offers(request)),
});

/**
 * The handlers of {@link PricingRpcs}, over `PriceLists`, `PriceListItems`, `DiscountRules` and `Pricing`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as CatalogueRpc from "@thomasfosterau/effect-biz/catalogue/Rpc";
 *
 * // Give it the pricing services, a protocol, and an `Api.RequestContext` of
 * // your own that names the caller's principal.
 * export const Server = RpcServer.layer(CatalogueRpc.PricingRpcs).pipe(
 *   Layer.provide(CatalogueRpc.layerPricing),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(CatalogueRpc.PricingRpcs.requests.has("pricing.quote")); // true
 * ```
 */
export const layerPricing = Groups.PricingRpcs.toLayer({
  "pricing.price-list.create": (input) =>
    Internal.withPriceLists((priceLists) => priceLists.create(input)),
  "pricing.price-list.get": ({ id }) => Internal.withPriceLists((priceLists) => priceLists.get(id)),
  "pricing.price-list.list": ({ query, page }) =>
    Internal.withPriceLists((priceLists) => priceLists.find(query, page)),
  "pricing.price-list.update": ({ id, input, version: read }) =>
    Internal.withPriceLists((priceLists) => priceLists.update(id, input, read)),
  "pricing.price-list.archive": ({ id, version: read }) =>
    Internal.withPriceLists((priceLists) => priceLists.archive(id, read)),
  "pricing.price-list.restore": ({ id, version: read }) =>
    Internal.withPriceLists((priceLists) => priceLists.restore(id, read)),
  "pricing.price-list-item.create": (input) =>
    Internal.withPriceListItems((priceListItems) => priceListItems.create(input)),
  "pricing.price-list-item.get": ({ id }) =>
    Internal.withPriceListItems((priceListItems) => priceListItems.get(id)),
  "pricing.price-list-item.list": ({ query, page }) =>
    Internal.withPriceListItems((priceListItems) => priceListItems.find(query, page)),
  "pricing.price-list-item.update": ({ id, input, version: read }) =>
    Internal.withPriceListItems((priceListItems) => priceListItems.update(id, input, read)),
  "pricing.price-list-item.archive": ({ id, version: read }) =>
    Internal.withPriceListItems((priceListItems) => priceListItems.archive(id, read)),
  "pricing.price-list-item.restore": ({ id, version: read }) =>
    Internal.withPriceListItems((priceListItems) => priceListItems.restore(id, read)),
  "pricing.discount-rule.create": (input) =>
    Internal.withDiscountRules((discountRules) => discountRules.create(input)),
  "pricing.discount-rule.get": ({ id }) =>
    Internal.withDiscountRules((discountRules) => discountRules.get(id)),
  "pricing.discount-rule.list": ({ query, page }) =>
    Internal.withDiscountRules((discountRules) => discountRules.find(query, page)),
  "pricing.discount-rule.update": ({ id, input, version: read }) =>
    Internal.withDiscountRules((discountRules) => discountRules.update(id, input, read)),
  "pricing.discount-rule.archive": ({ id, version: read }) =>
    Internal.withDiscountRules((discountRules) => discountRules.archive(id, read)),
  "pricing.discount-rule.restore": ({ id, version: read }) =>
    Internal.withDiscountRules((discountRules) => discountRules.restore(id, read)),
  "pricing.quote": (request) => Internal.withPricing((pricing) => pricing.quote(request)),
});
