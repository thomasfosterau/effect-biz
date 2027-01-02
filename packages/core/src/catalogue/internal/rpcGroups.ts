/**
 * The catalogue's RPC groups, without their handlers: what a client shares
 * with the host.
 * A browser loads it, so nothing here may need a service.
 *
 * @internal
 */

import * as Api from "../../Api.js";
import * as Audit from "../../Audit.js";
import * as Quantity from "../../Quantity.js";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Attribute from "../Attribute.js";
import * as Category from "../Category.js";
import * as DiscountRule from "../DiscountRule.js";
import * as Kit from "../Kit.js";
import * as PriceList from "../PriceList.js";
import * as PriceListItem from "../PriceListItem.js";
import * as Product from "../Product.js";
import * as Quote from "../Quote.js";
import * as SupplierProduct from "../SupplierProduct.js";
import * as Unit from "../Unit.js";
import * as Requests from "./requests.js";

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
  Rpc.make("unit.list", { payload: Requests.ListUnits, success: Api.page(Unit.Unit), error }),
  Rpc.make("unit.update", {
    payload: { id: unitId, input: Unit.UpdateInput, version },
    success: Unit.Unit,
    error,
  }),
  Rpc.make("unit.archive", { payload: { id: unitId, version }, success: Unit.Unit, error }),
  Rpc.make("unit.restore", { payload: { id: unitId, version }, success: Unit.Unit, error }),
  Rpc.make("unit.all", { success: Schema.Array(Unit.Definition), error }),
  Rpc.make("unit.convert", { payload: Requests.ConvertRequest, success: Quantity.Quantity, error }),
  Rpc.make("category.create", { payload: Category.CreateInput, success: Category.Category, error }),
  Rpc.make("category.get", { payload: { id: categoryId }, success: Category.Category, error }),
  Rpc.make("category.list", {
    payload: Requests.ListCategories,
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
    payload: Requests.ListAttributes,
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
    payload: Requests.SearchProducts,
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
    payload: Requests.AvailabilityRequest,
    success: Requests.Available,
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
    payload: Requests.ListSupplierProducts,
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
    payload: Requests.ListPriceLists,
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
    payload: Requests.ListPriceListItems,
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
    payload: Requests.ListDiscountRules,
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

/** Every RPC of the catalogue in one group, for a client of all of it. */
export const AllCatalogueRpcs: RpcGroup.RpcGroup<
  | RpcGroup.Rpcs<typeof CatalogueRpcs>
  | RpcGroup.Rpcs<typeof PricingRpcs>
  | RpcGroup.Rpcs<typeof SupplierProductRpcs>
> = CatalogueRpcs.merge(SupplierProductRpcs, PricingRpcs);
