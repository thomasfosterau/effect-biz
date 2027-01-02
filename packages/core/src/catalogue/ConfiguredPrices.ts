/**
 * What the options of a configured variant add to its product's price. The
 * configurator answers it; a host without one has no configured variants.
 *
 * See {@link Addition} for an example.
 *
 * @module
 */

import type * as BizError from "../BizError.js";
import * as Money from "../Money.js";
import type * as Tenancy from "../Tenancy.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Schema from "effect/Schema";
import type * as Product from "./Product.js";

/**
 * What one option adds to the price of one of the product's base unit.
 *
 * @example
 * ```ts
 * import * as ConfiguredPrices from "@thomasfosterau/effect-biz/catalogue/ConfiguredPrices";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 *
 * const oak: ConfiguredPrices.Addition = {
 *   text: "Top Oak",
 *   amounts: [Money.make(Decimal.make("120"), Currency.make("AUD"))],
 * };
 * console.log(oak.text); // "Top Oak"
 * ```
 */
export const Addition = Schema.Struct({
  /** What it is for, in words for a member of staff. */
  text: Schema.String,
  /** How much, in each currency it has a price in. A list in another currency does not price it. */
  amounts: Schema.Array(Money.Money),
});

/** What one option adds to the price of one of the product's base unit. */
export type Addition = typeof Addition.Type;

/** What the port answers. */
export interface Service {
  /**
   * What the options of each of these variants add; one that it does not know
   * is left out, and is refused a price. It refuses a configuration that its
   * product no longer comes in.
   */
  readonly additions: (
    variantIds: ReadonlyArray<Product.VariantId>,
  ) => Effect.Effect<
    HashMap.HashMap<Product.VariantId, ReadonlyArray<Addition>>,
    BizError.Unavailable | BizError.BusinessRuleViolation,
    Tenancy.TenantContext
  >;
}

/** The port to what the options of configured variants add to their price: it knows none unless the host gives another. */
export const ConfiguredPrices: Context.Reference<Service> = Context.Reference<Service>(
  "@effect-biz/catalogue/ConfiguredPrices/ConfiguredPrices",
  { defaultValue: () => ({ additions: () => Effect.succeed(HashMap.empty()) }) },
);
