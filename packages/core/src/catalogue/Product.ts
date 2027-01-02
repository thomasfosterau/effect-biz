/**
 * The product model: everything a business sells, buys, stocks or makes.
 *
 * A {@link Product} is what its {@link Variant}s share. A variant is what is
 * sold, stocked and priced, with a SKU of its own; a product that comes one
 * way has one variant, with no options. A `"kit"` is sold as one line and
 * picked as its {@link Component}s.
 *
 * See {@link variantOf} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as Extension from "../Extension.js";
import * as Id from "../Id.js";
import * as Percentage from "../Percentage.js";
import * as Quantity from "../Quantity.js";
import type * as Query from "../Query.js";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Attribute from "./Attribute.js";
import * as Barcode from "./Barcode.js";
import * as Category from "./Category.js";
import * as Unit from "./Unit.js";

/** The kind of entity a product is: what errors, events, extensions and policies name. */
export const ENTITY = "Product";

/** A product's id. */
export const ProductId = Id.make("ProductId");

/** A product's id. */
export type ProductId = typeof ProductId.Type;

/** A variant's id, unique across the tenant's products. */
export const VariantId = Id.make("VariantId");

/** A variant's id, unique across the tenant's products. */
export type VariantId = typeof VariantId.Type;

/** The id of one of a kit's components. */
export const ComponentId = Id.make("ComponentId");

/** The id of one of a kit's components. */
export type ComponentId = typeof ComponentId.Type;

/** The most variants one product may have. */
export const maxVariants = 1000;

const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** A stock keeping unit: the business's own code of a variant, unique in the tenant whatever its case. */
export const Sku = Text.check(Schema.isMaxLength(100));

/**
 * What a product is: `"stocked"` is counted in inventory, `"consumable"` is
 * bought and used without being counted, `"service"` is done, and `"kit"` is
 * other products sold as one.
 */
export const Kind = Schema.Literals(["stocked", "consumable", "service", "kit"]);

/** What a product is. */
export type Kind = typeof Kind.Type;

/** Where a product is in its life. Only an active one is to be sold or bought. */
export const Status = Schema.Literals(["draft", "active", "discontinued"]);

/** Where a product is in its life. */
export type Status = typeof Status.Type;

/** How a product's stock is told apart: not at all, by lot, or each by its own serial number. */
export const Tracking = Schema.Struct({
  /** What each piece of stock carries. */
  mode: Schema.Literals(["none", "lot", "serial"]),
  /** Whether each lot or serial number has an expiry date. */
  hasExpiry: Schema.Boolean,
}).check(
  Schema.makeFilter(({ mode, hasExpiry }) => mode !== "none" || !hasExpiry, {
    identifier: "Tracking",
    title: "Tracking",
    description: "Expiry dates only on lots or serial numbers",
    expected: "expiry dates only on lots or serial numbers",
  }),
);

/** How a product's stock is told apart. */
export type Tracking = typeof Tracking.Type;

/** A language's BCP 47 tag: `"fr"`, `"zh-Hant"`. */
const LanguageTag = Schema.String.check(Schema.isPattern(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/));

/** What a product is called and described as in another language. */
const Translation = Schema.Struct({
  /** What it is called. */
  name: Schema.optionalKey(Text),
  /** What there is to say of it. */
  description: Schema.optionalKey(Text),
});

/** A product's text by language, beside its own. */
export const Translations = Schema.Record(LanguageTag, Translation);

/** A product's text by language, beside its own. */
export type Translations = typeof Translations.Type;

/** The value a variant has of one attribute. */
export const VariantOption = Schema.Struct({
  /** The attribute. */
  attributeId: Attribute.AttributeId,
  /** The code of its value. */
  value: Attribute.ValueCode,
});

/** The value a variant has of one attribute. */
export type VariantOption = typeof VariantOption.Type;

/** An attribute a product's variants differ in, and which of its values they come in. */
export const Axis = Schema.Struct({
  /** The attribute. */
  attributeId: Attribute.AttributeId,
  /** The codes of the values the product comes in. */
  values: Schema.NonEmptyArray(Attribute.ValueCode),
});

/** An attribute a product's variants differ in, and which of its values they come in. */
export type Axis = typeof Axis.Type;

const Measure = Quantity.Quantity.check(
  Schema.makeFilter(({ amount }: Quantity.Quantity) => BigDecimal.isPositive(amount), {
    identifier: "PositiveQuantity",
    title: "Positive quantity",
    description: "A quantity greater than zero",
    expected: "a quantity greater than zero",
  }),
);

/** How big something is, each side in a unit of length. */
export const Dimensions = Schema.Struct({
  /** Its longest side on the ground. */
  length: Measure,
  /** Its other side on the ground. */
  width: Measure,
  /** How high it stands. */
  height: Measure,
});

/** How big something is. */
export type Dimensions = typeof Dimensions.Type;

/** One way a product comes: what is sold, stocked and priced. */
export class Variant extends Schema.Class<Variant, { readonly brand: unique symbol }>(
  "@effect-biz/catalogue/Product/Variant",
)({
  /** Its id. */
  id: VariantId,
  /** The business's own code of it. */
  sku: Schema.OptionFromNullOr(Sku),
  /** Its value of each of the product's attributes; none when the product comes one way. */
  options: Schema.Array(VariantOption),
  /** What it is made as, when that was configured for a customer: `"Width 1200 mm, Top Oak"`. */
  configuration: Schema.OptionFromNullOr(Text).pipe(
    Schema.withConstructorDefault(Effect.succeedNone),
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /** The numbers on it and on its packs. */
  barcodes: Schema.Array(Barcode.Barcode),
  /** What one of it weighs. */
  weight: Schema.OptionFromNullOr(Measure),
  /** How big one of it is. */
  dimensions: Schema.OptionFromNullOr(Dimensions),
  /** Whether the product no longer comes this way. Records that name it still do. */
  isRetired: Schema.Boolean,
}) {}

/** One thing that would do as a kit's component, and how much of it. */
export const Choice = Schema.Struct({
  /** The variant. */
  variantId: VariantId,
  /** How much of it one kit has. */
  quantity: Measure,
});

/** One thing that would do as a kit's component. */
export type Choice = typeof Choice.Type;

/** One thing a kit is made of. */
export const Component = Schema.Struct({
  /** Its id within the kit, which a buyer's choice names. */
  id: ComponentId,
  /** What will do: one variant, or several for the buyer to choose from. */
  choices: Schema.NonEmptyArray(Choice),
  /** Whether a kit has it only when the buyer asks. */
  isOptional: Schema.Boolean,
});

/** One thing a kit is made of. */
export type Component = typeof Component.Type;

const hundred = BigDecimal.fromBigInt(100n);

/** A percentage from 0 to 100. */
export const Fraction = Percentage.Percentage.check(
  Schema.makeFilter(
    ({ value }: Percentage.Percentage) =>
      !BigDecimal.isNegative(value) && BigDecimal.isLessThanOrEqualTo(value, hundred),
    {
      identifier: "Fraction",
      title: "Fraction",
      description: "A percentage from 0 to 100",
      expected: "a percentage from 0 to 100",
    },
  ),
);

/** How a kit is priced: by price lists as anything else is, or as its components less a discount. */
export const KitPricing = Schema.Union([
  Schema.TaggedStruct("Listed", {}),
  Schema.TaggedStruct("Components", {
    /** How much less than its components it costs. */
    discount: Fraction,
  }),
]);

/** How a kit is priced. */
export type KitPricing = typeof KitPricing.Type;

/** What a kit is made of, and how it is priced. */
export const Kit = Schema.Struct({
  /** What it is made of. */
  components: Schema.NonEmptyArray(Component),
  /** How it is priced. */
  pricing: KitPricing,
});

/** What a kit is made of, and how it is priced. */
export type Kit = typeof Kit.Type;

/** Something a business sells, buys, stocks or makes. */
export class Product extends Schema.Class<Product, { readonly brand: unique symbol }>(
  "@effect-biz/catalogue/Product/Product",
)({
  /** Its id. */
  id: ProductId,
  /** What it is called, in the business's own language. */
  name: Text,
  /** What there is to say of it. */
  description: Schema.OptionFromNullOr(Text),
  /** Its name and description in other languages. */
  translations: Translations,
  /** What it is. */
  kind: Kind,
  /** Where it is in its life. */
  status: Status,
  /** Whether it may be sold. */
  isSellable: Schema.Boolean,
  /** Whether it may be bought. */
  isPurchasable: Schema.Boolean,
  /** Whether the business makes it. */
  isManufacturable: Schema.Boolean,
  /** The category it is in. */
  categoryId: Schema.OptionFromNullOr(Category.CategoryId),
  /** The unit its stock is kept in. */
  baseUnit: Quantity.UnitCode,
  /** Its own conversions to the base unit, which win over the units' own. */
  packs: Schema.Array(Unit.Pack),
  /** The unit it is usually sold in, when that is not the base unit. */
  salesUnit: Schema.OptionFromNullOr(Quantity.UnitCode),
  /** The unit it is usually bought in, when that is not the base unit. */
  purchaseUnit: Schema.OptionFromNullOr(Quantity.UnitCode),
  /** How its stock is told apart. */
  tracking: Tracking,
  /** The host's or a locale package's code of how it is taxed: `"gst-free"`. */
  taxCategory: Schema.OptionFromNullOr(Text),
  /** The code that decides which ledger accounts it is posted to. */
  accountCategory: Schema.OptionFromNullOr(Text),
  /** What its variants differ in. */
  axes: Schema.Array(Axis),
  /** The ways it comes. */
  variants: Schema.NonEmptyArray(Variant),
  /** What it is made of, when it is a kit. */
  kit: Schema.OptionFromNullOr(Kit),
  /** The host's own fields (`Extension`). */
  extensions: Extension.Extensions,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/**
 * A query over products: core's `Query`, whose `search` matches a name in any
 * language and the SKUs, and conditions of its own. All must hold; a list
 * holds of a product with any one of its values.
 */
export interface ProductQuery extends Query.Query<Product> {
  /** Products with a variant of one of these SKUs, in any case. */
  readonly skus?: ReadonlyArray<string>;
  /** Products with one of these numbers on a variant or a pack of it. */
  readonly barcodes?: ReadonlyArray<string>;
  /** The products these variants are of. */
  readonly variantIds?: ReadonlyArray<VariantId>;
  /** Products in one of these categories themselves, not in one within it. */
  readonly categoryIds?: ReadonlyArray<Category.CategoryId>;
  /** Kits that one of these variants may be a component of. */
  readonly componentIds?: ReadonlyArray<VariantId>;
  /** Products with a variant that has this option. */
  readonly option?: VariantOption;
}

/** One of a kit's components as a command gives it. */
export const ComponentInput = Schema.Struct({
  /** The id of one the kit has already; a new one is given an id. */
  id: Schema.optionalKey(ComponentId),
  /** What will do. */
  choices: Schema.NonEmptyArray(Choice),
  /** Whether a kit has it only when the buyer asks: no by default. */
  isOptional: Schema.optionalKey(Schema.Boolean),
});

/** One of a kit's components as a command gives it. */
export type ComponentInput = typeof ComponentInput.Type;

/** What a kit is made of, as a command gives it. */
export const KitInput = Schema.Struct({
  /** What it is made of. */
  components: Schema.NonEmptyArray(ComponentInput),
  /** How it is priced. */
  pricing: KitPricing,
});

/** What a kit is made of, as a command gives it. */
export type KitInput = typeof KitInput.Type;

/** What is true of a variant, but for its options. */
const variantDetails = {
  /** The business's own code of it. */
  sku: Schema.optionalKey(Sku),
  /** The numbers on it and on its packs. */
  barcodes: Schema.optionalKey(Schema.Array(Barcode.Barcode)),
  /** What one of it weighs. */
  weight: Schema.optionalKey(Measure),
  /** How big one of it is. */
  dimensions: Schema.optionalKey(Dimensions),
};

/** What creating a product takes. It starts as a draft unless it is to be active, and comes one way unless it is given axes. */
export const CreateInput = Schema.Struct({
  ...variantDetails,
  /** What its variants differ in: a variant for every combination, with no SKU or barcode of its own from here. */
  axes: Schema.optionalKey(Schema.NonEmptyArray(Axis)),
  /** What each variant's SKU starts with, before its options' codes: `"TEE"` makes `"TEE-XL-RED"`. */
  skuPrefix: Schema.optionalKey(Text),
  /** What it is called. */
  name: Text,
  /** What there is to say of it. */
  description: Schema.optionalKey(Text),
  /** Its name and description in other languages. */
  translations: Schema.optionalKey(Translations),
  /** What it is. */
  kind: Kind,
  /** Whether it is active from the start: no by default. */
  isActive: Schema.optionalKey(Schema.Boolean),
  /** Whether it may be sold: yes by default. */
  isSellable: Schema.optionalKey(Schema.Boolean),
  /** Whether it may be bought: yes by default, but for a kit. */
  isPurchasable: Schema.optionalKey(Schema.Boolean),
  /** Whether the business makes it: no by default. */
  isManufacturable: Schema.optionalKey(Schema.Boolean),
  /** The category it is in. */
  categoryId: Schema.optionalKey(Category.CategoryId),
  /** The unit its stock is kept in. */
  baseUnit: Quantity.UnitCode,
  /** Its own conversions to the base unit. */
  packs: Schema.optionalKey(Schema.Array(Unit.Pack)),
  /** The unit it is usually sold in. */
  salesUnit: Schema.optionalKey(Quantity.UnitCode),
  /** The unit it is usually bought in. */
  purchaseUnit: Schema.optionalKey(Quantity.UnitCode),
  /** How its stock is told apart: not at all by default. */
  tracking: Schema.optionalKey(Tracking),
  /** How it is taxed. */
  taxCategory: Schema.optionalKey(Text),
  /** The code that decides which ledger accounts it is posted to. */
  accountCategory: Schema.optionalKey(Text),
  /** What it is made of: for a kit, and only a kit. */
  kit: Schema.optionalKey(KitInput),
  /** The host's own fields. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What creating a product takes. */
export type CreateInput = typeof CreateInput.Type;

/** What updating a product takes. What is left out stays; `None` clears; a list replaces the one there is. */
export const UpdateInput = Schema.Struct({
  /** What it is called. */
  name: Schema.optionalKey(Text),
  /** What there is to say of it. */
  description: Schema.optionalKey(Schema.OptionFromNullOr(Text)),
  /** Its name and description in other languages. */
  translations: Schema.optionalKey(Translations),
  /** Whether it may be sold. */
  isSellable: Schema.optionalKey(Schema.Boolean),
  /** Whether it may be bought. */
  isPurchasable: Schema.optionalKey(Schema.Boolean),
  /** Whether the business makes it. */
  isManufacturable: Schema.optionalKey(Schema.Boolean),
  /** The category it is in. */
  categoryId: Schema.optionalKey(Schema.OptionFromNullOr(Category.CategoryId)),
  /** The unit its stock is kept in, which is fixed once there is stock. */
  baseUnit: Schema.optionalKey(Quantity.UnitCode),
  /** Its own conversions to the base unit. */
  packs: Schema.optionalKey(Schema.Array(Unit.Pack)),
  /** The unit it is usually sold in. */
  salesUnit: Schema.optionalKey(Schema.OptionFromNullOr(Quantity.UnitCode)),
  /** The unit it is usually bought in. */
  purchaseUnit: Schema.optionalKey(Schema.OptionFromNullOr(Quantity.UnitCode)),
  /** How its stock is told apart, which is fixed once there is stock. */
  tracking: Schema.optionalKey(Tracking),
  /** How it is taxed. */
  taxCategory: Schema.optionalKey(Schema.OptionFromNullOr(Text)),
  /** The code that decides which ledger accounts it is posted to. */
  accountCategory: Schema.optionalKey(Schema.OptionFromNullOr(Text)),
  /** What it is made of: for a kit alone. */
  kit: Schema.optionalKey(KitInput),
  /** The host's own fields, added to those it has. */
  extensions: Schema.optionalKey(Extension.Extensions),
  /** The namespaces of the host's fields to remove. */
  removeExtensions: Schema.optionalKey(Schema.Array(Schema.String)),
});

/** What updating a product takes. */
export type UpdateInput = typeof UpdateInput.Type;

/** What generating a product's variants takes. */
export const GenerateInput = Schema.Struct({
  /** What the variants are to differ in, in place of what they did: a variant for every combination. */
  axes: Schema.NonEmptyArray(Axis),
  /** What each new variant's SKU starts with, before its options' codes: `"TEE"` makes `"TEE-XL-RED"`. No SKUs without it. */
  skuPrefix: Schema.optionalKey(Text),
});

/** What generating a product's variants takes. */
export type GenerateInput = typeof GenerateInput.Type;

/** What adding a configured variant takes. */
export const ConfiguredInput = Schema.Struct({
  ...variantDetails,
  /** What it is made as, in words for the customer: `"Width 1200 mm, Top Oak"`. */
  configuration: Text,
});

/** What adding a configured variant takes. */
export type ConfiguredInput = typeof ConfiguredInput.Type;

/** What updating a variant takes. What is left out stays; `None` clears. */
export const VariantInput = Schema.Struct({
  /** The business's own code of it. */
  sku: Schema.optionalKey(Schema.OptionFromNullOr(Sku)),
  /** The numbers on it and on its packs. */
  barcodes: Schema.optionalKey(Schema.Array(Barcode.Barcode)),
  /** What one of it weighs. */
  weight: Schema.optionalKey(Schema.OptionFromNullOr(Measure)),
  /** How big one of it is. */
  dimensions: Schema.optionalKey(Schema.OptionFromNullOr(Dimensions)),
  /** Whether the product no longer comes this way. */
  isRetired: Schema.optionalKey(Schema.Boolean),
});

/** What updating a variant takes. */
export type VariantInput = typeof VariantInput.Type;

/**
 * One of a product's variants, by id.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
 *
 * const variant = new Product.Variant({
 *   id: Product.VariantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
 *   sku: Option.some("TEE-L"),
 *   options: [],
 *   barcodes: [],
 *   weight: Option.none(),
 *   dimensions: Option.none(),
 *   isRetired: false,
 * });
 * const found = Product.variantOf({ variants: [variant] }, variant.id);
 * console.log(Option.flatMap(found, ({ sku }) => sku)); // Some("TEE-L")
 * ```
 */
export const variantOf = (
  { variants }: Pick<Product, "variants">,
  id: VariantId,
): Option.Option<Variant> => Array.findFirst(variants, (variant) => variant.id === id);

/** What two SKUs are compared by. */
export const skuKey = (sku: string): string => sku.trim().toLowerCase();

/** A product's name and description in a language, or its own where it has none. */
export const localised = (
  { name, description, translations }: Pick<Product, "name" | "description" | "translations">,
  language: string,
) => {
  const translation = translations[language] ?? {};
  return {
    name: translation.name ?? name,
    description: Option.orElse(Option.fromUndefinedOr(translation.description), () => description),
  };
};
