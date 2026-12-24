/**
 * The catalogue: units of measure, products and their variants, suppliers'
 * terms for them, price lists and pricing. See {@link name} for an example.
 *
 * @module
 */

/**
 * The published name of this package, for diagnostics and logging.
 *
 * @example
 * ```ts
 * import { name } from "@thomasfosterau/effect-biz-catalogue";
 *
 * console.log(name); // "@thomasfosterau/effect-biz-catalogue"
 * ```
 */
export const name = "@thomasfosterau/effect-biz-catalogue";

export * as Attribute from "./Attribute.js";
export * as AttributeEvent from "./AttributeEvent.js";
export * as AttributeRepository from "./AttributeRepository.js";
export * as Attributes from "./Attributes.js";
export * as Audience from "./Audience.js";
export * as AudienceSubscriber from "./AudienceSubscriber.js";
export * as Barcode from "./Barcode.js";
export * as Categories from "./Categories.js";
export * as Category from "./Category.js";
export * as CategoryEvent from "./CategoryEvent.js";
export * as CategoryRepository from "./CategoryRepository.js";
export * as DiscountRule from "./DiscountRule.js";
export * as DiscountRuleEvent from "./DiscountRuleEvent.js";
export * as DiscountRuleRepository from "./DiscountRuleRepository.js";
export * as DiscountRules from "./DiscountRules.js";
export * as InventoryUsage from "./InventoryUsage.js";
export * as Kit from "./Kit.js";
export * as Kits from "./Kits.js";
export * as PriceList from "./PriceList.js";
export * as PriceListEvent from "./PriceListEvent.js";
export * as PriceListItem from "./PriceListItem.js";
export * as PriceListItemEvent from "./PriceListItemEvent.js";
export * as PriceListItemRepository from "./PriceListItemRepository.js";
export * as PriceListItems from "./PriceListItems.js";
export * as PriceListRepository from "./PriceListRepository.js";
export * as PriceLists from "./PriceLists.js";
export * as Pricing from "./Pricing.js";
export * as Product from "./Product.js";
export * as ProductCosts from "./ProductCosts.js";
export * as ProductEvent from "./ProductEvent.js";
export * as ProductRepository from "./ProductRepository.js";
export * as Products from "./Products.js";
export * as Quote from "./Quote.js";
export * as Sql from "./Sql.js";
export * as SupplierProduct from "./SupplierProduct.js";
export * as SupplierProductEvent from "./SupplierProductEvent.js";
export * as SupplierProductRepository from "./SupplierProductRepository.js";
export * as SupplierProductSubscriber from "./SupplierProductSubscriber.js";
export * as SupplierProducts from "./SupplierProducts.js";
export * as Unit from "./Unit.js";
export * as UnitEvent from "./UnitEvent.js";
export * as UnitRepository from "./UnitRepository.js";
export * as Units from "./Units.js";
export * as Validity from "./Validity.js";
