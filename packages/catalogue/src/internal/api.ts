/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * call of a service as the caller.
 *
 * @internal
 */
import * as Api from "@thomasfosterau/effect-biz/Api";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Party from "@thomasfosterau/effect-biz-party/Party";
import type * as BigDecimal from "effect/BigDecimal";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Attribute from "../Attribute.js";
import * as Attributes from "../Attributes.js";
import * as Categories from "../Categories.js";
import * as Category from "../Category.js";
import * as DiscountRule from "../DiscountRule.js";
import * as DiscountRules from "../DiscountRules.js";
import * as Kit from "../Kit.js";
import * as Kits from "../Kits.js";
import * as PriceList from "../PriceList.js";
import * as PriceListItem from "../PriceListItem.js";
import * as PriceListItems from "../PriceListItems.js";
import * as PriceLists from "../PriceLists.js";
import * as Pricing from "../Pricing.js";
import * as Product from "../Product.js";
import * as Products from "../Products.js";
import * as SupplierProducts from "../SupplierProducts.js";
import * as Unit from "../Unit.js";
import * as Units from "../Units.js";

/** What a list of units may be filtered and sorted by. */
export const ListUnits = Api.listRequest({
  filter: { code: Quantity.UnitCode, name: Unit.Unit.fields.name, category: Unit.Category },
  range: {},
  sort: ["name", "code"],
});

/** What a list of product categories may be filtered and sorted by. */
export const ListCategories = Api.listRequest({
  filter: { name: Category.Category.fields.name },
  range: {},
  sort: ["name"],
});

/** What a list of product attributes may be filtered and sorted by. */
export const ListAttributes = Api.listRequest({
  filter: { name: Attribute.Attribute.fields.name },
  range: {},
  sort: ["name"],
});

/** What a list of products may be filtered and sorted by. */
export const ListProducts = Api.listRequest({
  filter: {
    kind: Product.Kind,
    status: Product.Status,
    isSellable: Schema.Boolean,
    isPurchasable: Schema.Boolean,
    isManufacturable: Schema.Boolean,
  },
  range: {},
  sort: ["name"],
});

/** What a list of supplier products may be filtered and sorted by. */
export const ListSupplierProducts = Api.listRequest({
  filter: {
    supplierId: Party.PartyId,
    productId: Product.ProductId,
    variantId: Product.VariantId,
    isPreferred: Schema.Boolean,
  },
  range: {},
  sort: ["priority"],
});

/** What a list of price lists may be filtered and sorted by. */
export const ListPriceLists = Api.listRequest({
  filter: {
    companyId: Tenancy.CompanyId,
    name: PriceList.PriceList.fields.name,
    currency: Currency.CurrencyCode,
    isTaxInclusive: Schema.Boolean,
  },
  range: {},
  sort: ["name", "priority"],
});

/** What a list of price list items may be filtered and sorted by. */
export const ListPriceListItems = Api.listRequest({
  filter: {
    priceListId: PriceList.PriceListId,
    targetKind: PriceListItem.TargetKind,
    targetId: PriceListItem.PriceListItem.fields.targetId,
    unit: Quantity.UnitCode,
  },
  range: {},
  sort: ["targetId"],
});

/** What a list of discount rules may be filtered and sorted by. */
export const ListDiscountRules = Api.listRequest({
  filter: {
    companyId: Tenancy.CompanyId,
    name: DiscountRule.DiscountRule.fields.name,
    level: DiscountRule.Level,
    isStackable: Schema.Boolean,
  },
  range: {},
  sort: ["name", "priority"],
});

/** The conditions of `Products.FindQuery` that are not on a field. */
const ProductsHolding = Schema.Struct({
  within: Schema.optionalKey(Category.CategoryId),
  categoryIds: Schema.optionalKey(Schema.Array(Category.CategoryId)),
  skus: Schema.optionalKey(Schema.Array(Schema.String)),
  barcodes: Schema.optionalKey(Schema.Array(Schema.String)),
  variantIds: Schema.optionalKey(Schema.Array(Product.VariantId)),
  componentIds: Schema.optionalKey(Schema.Array(Product.VariantId)),
  option: Schema.optionalKey(Product.VariantOption),
});

/** A list of products, with every condition a caller can write down. */
export const SearchProducts = Schema.Struct({
  ...ListProducts.fields,
  holding: Schema.optionalKey(ProductsHolding),
});

export type SearchProducts = typeof SearchProducts.Type;

/** What to convert: `Units.convert`'s arguments. */
export const ConvertRequest = Schema.Struct({
  quantity: Quantity.Quantity,
  to: Quantity.UnitCode,
  options: Schema.optionalKey(
    Schema.Struct({
      productId: Schema.optionalKey(Product.ProductId),
      rounding: Schema.optionalKey(Rounding.RoundingMode),
    }),
  ),
}) satisfies Schema.Codec<
  {
    readonly quantity: Quantity.Quantity;
    readonly to: Quantity.UnitCode;
    readonly options?: Units.ConvertOptions;
  },
  unknown
>;

/** Which kit to say there is how much of: `Kits.available`'s arguments. */
export const AvailabilityRequest = Schema.Struct({
  variantId: Product.VariantId,
  selections: Schema.optionalKey(Schema.Array(Kit.Selection)),
}) satisfies Schema.Codec<
  { readonly variantId: Product.VariantId; readonly selections?: ReadonlyArray<Kit.Selection> },
  unknown
>;

/** How many of a kit there are; null when none of its components is counted. */
export const Available = Schema.OptionFromNullOr(Decimal.Decimal) satisfies Schema.Codec<
  Option.Option<BigDecimal.BigDecimal>,
  unknown
>;

/** Runs a call of `Units` as the caller. */
export const withUnits = <A, E extends BizError.BizError, R>(
  call: (units: Units.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Units.Units.use(call));

/** Runs a call of `Categories` as the caller. */
export const withCategories = <A, E extends BizError.BizError, R>(
  call: (categories: Categories.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Categories.Categories.use(call));

/** Runs a call of `Attributes` as the caller. */
export const withAttributes = <A, E extends BizError.BizError, R>(
  call: (attributes: Attributes.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Attributes.Attributes.use(call));

/** Runs a call of `Products` as the caller. */
export const withProducts = <A, E extends BizError.BizError, R>(
  call: (products: Products.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Products.Products.use(call));

/** Runs a call of `SupplierProducts` as the caller. */
export const withSupplierProducts = <A, E extends BizError.BizError, R>(
  call: (supplierProducts: SupplierProducts.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(SupplierProducts.SupplierProducts.use(call));

/** Runs a call of `PriceLists` as the caller. */
export const withPriceLists = <A, E extends BizError.BizError, R>(
  call: (priceLists: PriceLists.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(PriceLists.PriceLists.use(call));

/** Runs a call of `PriceListItems` as the caller. */
export const withPriceListItems = <A, E extends BizError.BizError, R>(
  call: (priceListItems: PriceListItems.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(PriceListItems.PriceListItems.use(call));

/** Runs a call of `DiscountRules` as the caller. */
export const withDiscountRules = <A, E extends BizError.BizError, R>(
  call: (discountRules: DiscountRules.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(DiscountRules.DiscountRules.use(call));

/** Runs a call of `Kits` as the caller. */
export const withKits = <A, E extends BizError.BizError, R>(
  call: (kits: Kits.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Kits.Kits.use(call));

/** Runs a call of `Pricing` as the caller. */
export const withPricing = <A, E extends BizError.BizError, R>(
  call: (pricing: Pricing.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Pricing.Pricing.use(call));

/** Runs a list of products. */
export const findProducts = ({ query, page, holding }: SearchProducts) =>
  withProducts((products) => products.find({ ...query, ...holding }, page));
