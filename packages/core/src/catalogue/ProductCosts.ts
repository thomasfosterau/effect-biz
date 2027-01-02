/**
 * What a product costs the business, for prices that are so much more than
 * that. Inventory's valuation can answer it, or suppliers' terms.
 *
 * See {@link layerNone} for an example.
 *
 * @module
 */

import * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Currency from "../Currency.js";
import * as Money from "../Money.js";
import * as Tenancy from "../Tenancy.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Product from "./Product.js";

/** Which costs are wanted. */
export interface Request {
  /** The variants. */
  readonly variantIds: ReadonlyArray<Product.VariantId>;
  /** The currency to give them in. */
  readonly currency: Currency.CurrencyCode;
  /** The day. */
  readonly on: CalendarDate.CalendarDate;
}

/** The port to what products cost. */
export class ProductCosts extends Context.Service<
  ProductCosts,
  {
    /** What one of each variant's base unit costs, in the currency asked for; one it does not know is left out. */
    readonly costs: (
      request: Request,
    ) => Effect.Effect<
      HashMap.HashMap<Product.VariantId, Money.Money>,
      BizError.Unavailable,
      Tenancy.TenantContext
    >;
  }
>()("@effect-biz/catalogue/ProductCosts/ProductCosts") {}

/**
 * No costs, for a business that prices nothing by them.
 *
 * @example
 * ```ts
 * import { Effect, HashMap } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
 *
 * const program = ProductCosts.ProductCosts.use(({ costs }) =>
 *   costs({
 *     variantIds: [],
 *     currency: Currency.make("AUD"),
 *     on: CalendarDate.CalendarDate.make("2026-03-01"),
 *   }),
 * ).pipe(
 *   Effect.provide(ProductCosts.layerNone),
 *   Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 * );
 * console.log(HashMap.size(Effect.runSync(program))); // 0
 * ```
 */
export const layerNone: Layer.Layer<ProductCosts> = Layer.succeed(
  ProductCosts,
  ProductCosts.of({ costs: () => Effect.succeed(HashMap.empty()) }),
);
