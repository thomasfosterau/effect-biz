/**
 * What a price list's item is: what one thing costs on the list, by how much
 * is bought.
 *
 * See {@link priceFor} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import type * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import * as PriceList from "./PriceList.js";
import * as Product from "./Product.js";
import * as SupplierProduct from "./SupplierProduct.js";

/** The kind of entity a price list's item is: what errors, events and policies name. */
export const ENTITY = "PriceListItem";

/** The id of a price list's item. */
export const PriceListItemId = Id.make("PriceListItemId");

/** The id of a price list's item. */
export type PriceListItemId = typeof PriceListItemId.Type;

/** What an item prices. The most particular wins: a variant's, then its product's, then the nearest category's. */
export const TargetKind = Schema.Literals(["variant", "product", "category"]);

/** What an item prices. */
export type TargetKind = typeof TargetKind.Type;

const zero = BigDecimal.fromBigInt(0n);

/** A percentage of zero or more. */
const Markup = Percentage.Percentage.check(
  Schema.makeFilter(({ value }: Percentage.Percentage) => !BigDecimal.isNegative(value), {
    identifier: "Markup",
    title: "Markup",
    description: "A percentage of zero or more",
    expected: "a percentage of zero or more",
  }),
);

/** How a price is given. */
export const Pricing = Schema.Union([
  Schema.TaggedStruct("Fixed", {
    /** What one of the item's unit costs. */
    price: SupplierProduct.Price,
  }),
  Schema.TaggedStruct("CostPlus", {
    /** How much more than it costs the business: 25 makes a cost of 8 a price of 10. */
    markup: Markup,
  }),
  Schema.TaggedStruct("OffBase", {
    /** How much less than on the list this one is based on, in place of that list's adjustment. */
    discount: Product.Fraction,
  }),
]);

/** How a price is given. */
export type Pricing = typeof Pricing.Type;

/** A price, and from how much bought it holds. */
export const Break = Schema.Struct({
  /** The least to buy for it, in the item's unit: 0 for any quantity. */
  from: Decimal.Decimal.check(Schema.isGreaterThanOrEqualToBigDecimal(zero)),
  /** The price. */
  pricing: Pricing,
});

/** A price, and from how much bought it holds. */
export type Break = typeof Break.Type;

/** An item's prices by quantity, one for each quantity they start at. */
export const Breaks = Schema.NonEmptyArray(Break).check(
  Schema.makeFilter(
    (breaks) =>
      Arr.dedupeWith(breaks, (one, other) => BigDecimal.equals(one.from, other.from)).length ===
      breaks.length,
    {
      identifier: "Breaks",
      title: "Quantity breaks",
      description: "Prices that each start at a quantity of their own",
      expected: "prices that each start at a quantity of their own",
    },
  ),
);

/** An item's prices by quantity. */
export type Breaks = typeof Breaks.Type;

const Target = Schema.NonEmptyString.check(Schema.isMaxLength(100));

/** What one thing costs on a price list. */
export class PriceListItem extends Schema.Class<PriceListItem, { readonly brand: unique symbol }>(
  "@effect-biz-catalogue/PriceListItem/PriceListItem",
)({
  /** Its id. */
  id: PriceListItemId,
  /** The list it is on. */
  priceListId: PriceList.PriceListId,
  /** What kind of thing it prices. */
  targetKind: TargetKind,
  /** The id of the variant, product or category it prices. */
  targetId: Target,
  /** The unit its prices are for, and its breaks count. */
  unit: Quantity.UnitCode,
  /** Its prices by quantity. */
  breaks: Breaks,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What adding an item takes. */
export const CreateInput = Schema.Struct({
  /** The list it is on. */
  priceListId: PriceList.PriceListId,
  /** What kind of thing it prices. */
  targetKind: TargetKind,
  /** The id of the variant, product or category it prices. */
  targetId: Target,
  /** The unit its prices are for, and its breaks count. */
  unit: Quantity.UnitCode,
  /** Its prices by quantity. */
  breaks: Breaks,
});

/** What adding an item takes. */
export type CreateInput = typeof CreateInput.Type;

/** What updating an item takes: its prices, in place of those it had. */
export const UpdateInput = Schema.Struct({
  /** Its prices by quantity. */
  breaks: Breaks,
});

/** What updating an item takes. */
export type UpdateInput = typeof UpdateInput.Type;

const byQuantity = O.mapInput(BigDecimal.Order, ({ from }: Break) => from);

/**
 * The price for so much: the one that starts nearest below it. `None` for
 * less than any starts at. `isEnough` says whether so much is bought, for a
 * caller that counts in another unit.
 *
 * @example
 * ```ts
 * import { BigDecimal, Option } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as PriceListItem from "@thomasfosterau/effect-biz-catalogue/PriceListItem";
 *
 * const from = (quantity: string, price: string): PriceListItem.Break => ({
 *   from: Decimal.make(quantity),
 *   pricing: { _tag: "Fixed", price: Money.make(Decimal.make(price), Currency.make("AUD")) },
 * });
 * const bought = Decimal.make("25");
 * const found = PriceListItem.priceFor([from("1", "10"), from("20", "9"), from("50", "8")], (least) =>
 *   BigDecimal.isLessThanOrEqualTo(least, bought),
 * );
 * console.log(Option.map(found, (each) => BigDecimal.format(each.from))); // Some("20")
 * ```
 */
export const priceFor = (
  breaks: ReadonlyArray<Break>,
  isEnough: (from: BigDecimal.BigDecimal) => boolean,
): Option.Option<Break> =>
  Arr.last(
    Arr.sort(
      Arr.filter(breaks, ({ from }) => isEnough(from)),
      byQuantity,
    ),
  );
