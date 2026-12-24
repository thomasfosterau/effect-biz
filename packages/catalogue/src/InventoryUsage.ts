/**
 * What the catalogue asks of inventory: whether there is stock of a variant,
 * and how much of it is free. The inventory module implements it; a business
 * that keeps no stock uses {@link layerNone}.
 *
 * See {@link layerNone} for an example.
 *
 * @module
 */

import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import type * as Product from "./Product.js";

/** The port to inventory. */
export class InventoryUsage extends Context.Service<
  InventoryUsage,
  {
    /** Whether any of these variants has, or ever had, a stock movement. */
    readonly hasStock: (
      variantIds: ReadonlyArray<Product.VariantId>,
    ) => Effect.Effect<boolean, BizError.Unavailable, Tenancy.TenantContext>;
    /** How much of each variant is free to promise, in its product's base unit; one left out has none. */
    readonly available: (
      variantIds: ReadonlyArray<Product.VariantId>,
    ) => Effect.Effect<
      HashMap.HashMap<Product.VariantId, BigDecimal.BigDecimal>,
      BizError.Unavailable,
      Tenancy.TenantContext
    >;
  }
>()("@effect-biz-catalogue/InventoryUsage/InventoryUsage") {}

/**
 * No stock of anything.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as InventoryUsage from "@thomasfosterau/effect-biz-catalogue/InventoryUsage";
 *
 * const program = InventoryUsage.InventoryUsage.use((inventory) => inventory.hasStock([])).pipe(
 *   Effect.provide(InventoryUsage.layerNone),
 *   Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 * );
 * console.log(Effect.runSync(program)); // false
 * ```
 */
export const layerNone: Layer.Layer<InventoryUsage> = Layer.succeed(
  InventoryUsage,
  InventoryUsage.of({
    hasStock: () => Effect.succeed(false),
    available: () => Effect.succeed(HashMap.empty()),
  }),
);
