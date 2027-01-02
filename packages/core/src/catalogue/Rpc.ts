/**
 * The catalogue's services over `effect/rpc`, a group for each part of it, so
 * that a host serves the parts it uses.
 *
 * See {@link layerPricing} for an example.
 *
 * @module
 */

import * as Api from "../Api.js";
import * as Audit from "../Audit.js";
import * as Quantity from "../Quantity.js";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Internal from "./internal/api.js";
import * as Attribute from "./Attribute.js";
import * as Category from "./Category.js";
import * as DiscountRule from "./DiscountRule.js";
import * as Kit from "./Kit.js";
import * as PriceList from "./PriceList.js";
import * as PriceListItem from "./PriceListItem.js";
import * as Product from "./Product.js";
import * as Quote from "./Quote.js";
import * as SupplierProduct from "./SupplierProduct.js";
import * as Unit from "./Unit.js";

const { UnitId: unitId } = Unit;
const { CategoryId: categoryId } = Category;
const { AttributeId: attributeId } = Attribute;
const { ProductId: productId, VariantId: variantId } = Product;
const { SupplierProductId: supplierProductId } = SupplierProduct;
const { PriceListId: priceListId } = PriceList;
const { PriceListItemId: priceListItemId } = PriceListItem;
const { DiscountRuleId: discountRuleId } = DiscountRule;
const error = Api.Errors;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** Every command and query of `Units`, `Categories`, `Attributes`, `Products` and `Kits`. */
export const CatalogueRpcs = RpcGroup.make(
  Rpc.make("unit.create", { payload: Unit.CreateInput, success: Unit.Unit, error }),
  Rpc.make("unit.get", { payload: { id: unitId }, success: Unit.Unit, error }),
  Rpc.make("unit.list", { payload: Internal.ListUnits, success: Api.page(Unit.Unit), error }),
  Rpc.make("unit.update", {
    payload: { id: unitId, input: Unit.UpdateInput, version },
    success: Unit.Unit,
    error,
  }),
  Rpc.make("unit.archive", { payload: { id: unitId, version }, success: Unit.Unit, error }),
  Rpc.make("unit.restore", { payload: { id: unitId, version }, success: Unit.Unit, error }),
  Rpc.make("unit.all", { success: Schema.Array(Unit.Definition), error }),
  Rpc.make("unit.convert", { payload: Internal.ConvertRequest, success: Quantity.Quantity, error }),
  Rpc.make("category.create", { payload: Category.CreateInput, success: Category.Category, error }),
  Rpc.make("category.get", { payload: { id: categoryId }, success: Category.Category, error }),
  Rpc.make("category.list", {
    payload: Internal.ListCategories,
    success: Api.page(Category.Category),
    error,
  }),
  Rpc.make("category.update", {
    payload: { id: categoryId, input: Category.UpdateInput, version },
    success: Category.Category,
    error,
  }),
  Rpc.make("category.archive", {
    payload: { id: categoryId, version },
    success: Category.Category,
    error,
  }),
  Rpc.make("category.restore", {
    payload: { id: categoryId, version },
    success: Category.Category,
    error,
  }),
  Rpc.make("attribute.create", {
    payload: Attribute.CreateInput,
    success: Attribute.Attribute,
    error,
  }),
  Rpc.make("attribute.get", { payload: { id: attributeId }, success: Attribute.Attribute, error }),
  Rpc.make("attribute.list", {
    payload: Internal.ListAttributes,
    success: Api.page(Attribute.Attribute),
    error,
  }),
  Rpc.make("attribute.update", {
    payload: { id: attributeId, input: Attribute.UpdateInput, version },
    success: Attribute.Attribute,
    error,
  }),
  Rpc.make("attribute.archive", {
    payload: { id: attributeId, version },
    success: Attribute.Attribute,
    error,
  }),
  Rpc.make("attribute.restore", {
    payload: { id: attributeId, version },
    success: Attribute.Attribute,
    error,
  }),
  Rpc.make("product.create", { payload: Product.CreateInput, success: Product.Product, error }),
  Rpc.make("product.get", { payload: { id: productId }, success: Product.Product, error }),
  Rpc.make("product.list", {
    payload: Internal.SearchProducts,
    success: Api.page(Product.Product),
    error,
  }),
  Rpc.make("product.update", {
    payload: { id: productId, input: Product.UpdateInput, version },
    success: Product.Product,
    error,
  }),
  Rpc.make("product.generate-variants", {
    payload: { id: productId, input: Product.GenerateInput, version },
    success: Product.Product,
    error,
  }),
  Rpc.make("product.add-configured", {
    payload: { id: productId, input: Product.ConfiguredInput, version },
    success: Product.Product,
    error,
  }),
  Rpc.make("product.update-variant", {
    payload: { id: productId, variantId, input: Product.VariantInput, version },
    success: Product.Product,
    error,
  }),
  Rpc.make("product.activate", {
    payload: { id: productId, version },
    success: Product.Product,
    error,
  }),
  Rpc.make("product.discontinue", {
    payload: { id: productId, version },
    success: Product.Product,
    error,
  }),
  Rpc.make("product.archive", {
    payload: { id: productId, version },
    success: Product.Product,
    error,
  }),
  Rpc.make("product.restore", {
    payload: { id: productId, version },
    success: Product.Product,
    error,
  }),
  Rpc.make("product.explode-kit", {
    payload: Kit.ExplodeRequest,
    success: Schema.Array(Kit.Line),
    error,
  }),
  Rpc.make("product.kit-availability", {
    payload: Internal.AvailabilityRequest,
    success: Internal.Available,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("catalogue.")
  .middleware(Api.RpcContext);

/** Every command and query of `SupplierProducts`. */
export const SupplierProductRpcs = RpcGroup.make(
  Rpc.make("supplier-product.create", {
    payload: SupplierProduct.CreateInput,
    success: SupplierProduct.SupplierProduct,
    error,
  }),
  Rpc.make("supplier-product.get", {
    payload: { id: supplierProductId },
    success: SupplierProduct.SupplierProduct,
    error,
  }),
  Rpc.make("supplier-product.list", {
    payload: Internal.ListSupplierProducts,
    success: Api.page(SupplierProduct.SupplierProduct),
    error,
  }),
  Rpc.make("supplier-product.update", {
    payload: { id: supplierProductId, input: SupplierProduct.UpdateInput, version },
    success: SupplierProduct.SupplierProduct,
    error,
  }),
  Rpc.make("supplier-product.archive", {
    payload: { id: supplierProductId, version },
    success: SupplierProduct.SupplierProduct,
    error,
  }),
  Rpc.make("supplier-product.restore", {
    payload: { id: supplierProductId, version },
    success: SupplierProduct.SupplierProduct,
    error,
  }),
  Rpc.make("supplier-product.for-variant", {
    payload: { variantId },
    success: Schema.Array(SupplierProduct.SupplierProduct),
    error,
  }),
  Rpc.make("supplier-product.offers", {
    payload: SupplierProduct.OfferRequest,
    success: Schema.Array(SupplierProduct.Offer),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("supplier-products.")
  .middleware(Api.RpcContext);

/** Every command and query of `PriceLists`, `PriceListItems`, `DiscountRules` and `Pricing`. */
export const PricingRpcs = RpcGroup.make(
  Rpc.make("price-list.create", {
    payload: PriceList.CreateInput,
    success: PriceList.PriceList,
    error,
  }),
  Rpc.make("price-list.get", { payload: { id: priceListId }, success: PriceList.PriceList, error }),
  Rpc.make("price-list.list", {
    payload: Internal.ListPriceLists,
    success: Api.page(PriceList.PriceList),
    error,
  }),
  Rpc.make("price-list.update", {
    payload: { id: priceListId, input: PriceList.UpdateInput, version },
    success: PriceList.PriceList,
    error,
  }),
  Rpc.make("price-list.archive", {
    payload: { id: priceListId, version },
    success: PriceList.PriceList,
    error,
  }),
  Rpc.make("price-list.restore", {
    payload: { id: priceListId, version },
    success: PriceList.PriceList,
    error,
  }),
  Rpc.make("price-list-item.create", {
    payload: PriceListItem.CreateInput,
    success: PriceListItem.PriceListItem,
    error,
  }),
  Rpc.make("price-list-item.get", {
    payload: { id: priceListItemId },
    success: PriceListItem.PriceListItem,
    error,
  }),
  Rpc.make("price-list-item.list", {
    payload: Internal.ListPriceListItems,
    success: Api.page(PriceListItem.PriceListItem),
    error,
  }),
  Rpc.make("price-list-item.update", {
    payload: { id: priceListItemId, input: PriceListItem.UpdateInput, version },
    success: PriceListItem.PriceListItem,
    error,
  }),
  Rpc.make("price-list-item.archive", {
    payload: { id: priceListItemId, version },
    success: PriceListItem.PriceListItem,
    error,
  }),
  Rpc.make("price-list-item.restore", {
    payload: { id: priceListItemId, version },
    success: PriceListItem.PriceListItem,
    error,
  }),
  Rpc.make("discount-rule.create", {
    payload: DiscountRule.CreateInput,
    success: DiscountRule.DiscountRule,
    error,
  }),
  Rpc.make("discount-rule.get", {
    payload: { id: discountRuleId },
    success: DiscountRule.DiscountRule,
    error,
  }),
  Rpc.make("discount-rule.list", {
    payload: Internal.ListDiscountRules,
    success: Api.page(DiscountRule.DiscountRule),
    error,
  }),
  Rpc.make("discount-rule.update", {
    payload: { id: discountRuleId, input: DiscountRule.UpdateInput, version },
    success: DiscountRule.DiscountRule,
    error,
  }),
  Rpc.make("discount-rule.archive", {
    payload: { id: discountRuleId, version },
    success: DiscountRule.DiscountRule,
    error,
  }),
  Rpc.make("discount-rule.restore", {
    payload: { id: discountRuleId, version },
    success: DiscountRule.DiscountRule,
    error,
  }),
  Rpc.make("quote", { payload: Quote.Request, success: Quote.Quote, error }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("pricing.")
  .middleware(Api.RpcContext);

/** The handlers of {@link CatalogueRpcs}, over `Units`, `Categories`, `Attributes`, `Products` and `Kits`. */
export const layerCatalogue = CatalogueRpcs.toLayer({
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
export const layerSupplierProducts = SupplierProductRpcs.toLayer({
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
export const layerPricing = PricingRpcs.toLayer({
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
