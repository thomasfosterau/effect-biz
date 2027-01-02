/**
 * The requests of the lists and searches, which the HTTP and RPC surfaces share.
 * A browser loads it, so nothing here may need a service.
 *
 * @internal
 */

import * as Api from "../../Api.js";
import * as Currency from "../../Currency.js";
import * as Decimal from "../../Decimal.js";
import * as Quantity from "../../Quantity.js";
import * as Rounding from "../../Rounding.js";
import * as Tenancy from "../../Tenancy.js";
import * as Party from "../../party/Party.js";
import type * as BigDecimal from "effect/BigDecimal";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Attribute from "../Attribute.js";
import * as Category from "../Category.js";
import * as DiscountRule from "../DiscountRule.js";
import * as Kit from "../Kit.js";
import * as PriceList from "../PriceList.js";
import * as PriceListItem from "../PriceListItem.js";
import * as Product from "../Product.js";
import * as Unit from "../Unit.js";
import type * as Units from "../Units.js";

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
