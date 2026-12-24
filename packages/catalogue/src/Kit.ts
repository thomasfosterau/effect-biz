/**
 * What a kit is asked for with, and what it is picked as. What a kit is made
 * of is on its product (`Product.Kit`); `./Kits` works out the rest.
 *
 * See {@link needsOf} for an example.
 *
 * @module
 */

import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Product from "./Product.js";

/**
 * A buyer's say on one of a kit's components, or of a kit's within it: that
 * they want it, when it is optional, and which of its choices.
 */
export const Selection = Schema.Struct({
  /** The component. */
  componentId: Product.ComponentId,
  /** The choice; needed where there are several. */
  variantId: Schema.optionalKey(Product.VariantId),
});

/** A buyer's say on one of a kit's components. */
export type Selection = typeof Selection.Type;

/** What to pick, and how much of it. */
export const Line = Schema.Struct({
  /** The variant. */
  variantId: Product.VariantId,
  /** Its product. */
  productId: Product.ProductId,
  /** How much of it, in the product's base unit. */
  quantity: Quantity.Quantity,
});

/** What to pick, and how much of it. */
export type Line = typeof Line.Type;

/** A kit, or any variant, to take apart. */
export const ExplodeRequest = Schema.Struct({
  /** The variant. */
  variantId: Product.VariantId,
  /** How much of it. */
  quantity: Quantity.NonNegativeQuantity,
  /** The buyer's say on its components. */
  selections: Schema.optionalKey(Schema.Array(Selection)),
});

/** A kit, or any variant, to take apart. */
export type ExplodeRequest = typeof ExplodeRequest.Type;

/**
 * How much of each variant some lines come to, whichever components they are
 * of.
 *
 * @example
 * ```ts
 * import { BigDecimal, HashMap, Option } from "effect";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
 * import * as Kit from "@thomasfosterau/effect-biz-catalogue/Kit";
 * import * as Product from "@thomasfosterau/effect-biz-catalogue/Product";
 *
 * const variantId = Product.VariantId.make("0190a6e4-1c2d-7abc-8def-000000000001");
 * const productId = Product.ProductId.make("0190a6e4-1c2d-7abc-8def-000000000002");
 * const line = (amount: string) => ({
 *   variantId,
 *   productId,
 *   quantity: new Quantity.Quantity({ amount: Decimal.make(amount), unit: Quantity.UnitCode.make("EA") }),
 * });
 * const needs = Kit.needsOf([line("2"), line("3")]);
 * console.log(Option.map(HashMap.get(needs, variantId), BigDecimal.format)); // Some("5")
 * ```
 */
export const needsOf = (
  lines: ReadonlyArray<Pick<Line, "variantId" | "quantity">>,
): HashMap.HashMap<Product.VariantId, BigDecimal.BigDecimal> =>
  Arr.reduce(
    lines,
    HashMap.empty<Product.VariantId, BigDecimal.BigDecimal>(),
    (needs, { variantId, quantity }) =>
      HashMap.modifyAt(needs, variantId, (held) =>
        Option.some(
          Option.match(held, {
            onNone: () => quantity.amount,
            onSome: (amount) => BigDecimal.sum(amount, quantity.amount),
          }),
        ),
      ),
  );
