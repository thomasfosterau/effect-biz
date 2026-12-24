/**
 * The kit service: what a bundle sold as one line is picked as, and how many
 * of it there is stock for.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import type * as Parties from "@thomasfosterau/effect-biz-party/Parties";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Internal from "./internal/kits.js";
import { reachable, unitsIn } from "./internal/reads.js";
import { validated } from "./internal/service.js";
import * as InventoryUsage from "./InventoryUsage.js";
import * as Kit from "./Kit.js";
import * as Product from "./Product.js";
import * as ProductRepository from "./ProductRepository.js";
import * as Products from "./Products.js";
import * as UnitRepository from "./UnitRepository.js";

/** What reading a kit fails with. */
export type ReadError =
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.ValidationError
  | BizError.BusinessRuleViolation;

/** The kit service's shape. Each method asks for `product:list`. */
export interface Service {
  /**
   * What to pick for so much of a variant, each line in its product's base
   * unit: a kit's components, and those of any kit among them, or the variant
   * itself when it is no kit. A component with several choices and none
   * selected is `catalogue.choice-required`; an amount its unit can't hold,
   * `catalogue.inexact-conversion`.
   */
  readonly explode: (
    request: Kit.ExplodeRequest,
  ) => Effect.Effect<ReadonlyArray<Kit.Line>, ReadError, Parties.CallContext>;
  /**
   * How many whole kits there is free stock for, or how much of a variant
   * that is no kit, in its base unit. `None` when nothing in it is stocked,
   * so that stock does not limit it.
   */
  readonly available: (
    variantId: Product.VariantId,
    selections?: ReadonlyArray<Kit.Selection>,
  ) => Effect.Effect<Option.Option<BigDecimal.BigDecimal>, ReadError, Parties.CallContext>;
}

/**
 * The kit service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Kits extends Context.Service<Kits, Service>()("@effect-biz-catalogue/Kits/Kits") {}

const dependencies = Effect.all(
  {
    products: Effect.service(ProductRepository.ProductRepository),
    units: Effect.service(UnitRepository.UnitRepository),
    inventory: Effect.service(InventoryUsage.InventoryUsage),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

const whole = new Rounding.RoundingPolicy({ mode: "floor", scale: 0 });

const serviceOf = ({
  products,
  units,
  inventory,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = Effect.provideService(
    Authorization.authorize(Products.actions.action("list"), Auth.Entity.ref(Product.ENTITY, "*")),
    Auth.Authorizer.Authorizer,
    authorizer,
  );
  return {
    explode: Effect.fn("Kits.explode")(function* (raw) {
      const { variantId, quantity, selections = [] } = yield* validated(Kit.ExplodeRequest, raw);
      yield* authorize;
      const known = yield* unitsIn(units);
      const found = yield* reachable(products, [variantId]);
      return yield* Effect.fromResult(
        Internal.explode(found, known, variantId, quantity, selections),
      );
    }),
    available: Effect.fn("Kits.available")(function* (variantId, selections = []) {
      yield* authorize;
      const known = yield* unitsIn(units);
      const found = yield* reachable(products, [variantId]);
      const { baseUnit, kit } = yield* Effect.fromResult(Internal.productIn(found, variantId));
      const lines = yield* Effect.fromResult(
        Internal.explode(
          found,
          known,
          variantId,
          new Quantity.Quantity({ amount: Decimal.one, unit: baseUnit }),
          selections,
        ),
      );
      const stocked = Arr.filter(lines, (line) =>
        Option.exists(HashMap.get(found, line.variantId), ({ kind }) => kind === "stocked"),
      );
      const needs = Arr.fromIterable(HashMap.entries(Kit.needsOf(stocked)));
      const free = yield* inventory.available(Arr.map(needs, ([id]) => id));
      const enoughFor = Arr.map(needs, ([id, need]) => {
        const amount = Option.getOrElse(HashMap.get(free, id), () => Decimal.zero);
        return Option.isNone(kit)
          ? amount
          : Option.getOrElse(Decimal.divide(amount, need, whole), () => Decimal.zero);
      });
      return Arr.isReadonlyArrayNonEmpty(enoughFor)
        ? Option.some(Arr.min(enoughFor, BigDecimal.Order))
        : Option.none();
    }),
  };
};

/**
 * The {@link Kits} service.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Result } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as InventoryUsage from "@thomasfosterau/effect-biz-catalogue/InventoryUsage";
 * import * as Kits from "@thomasfosterau/effect-biz-catalogue/Kits";
 * import * as Product from "@thomasfosterau/effect-biz-catalogue/Product";
 * import * as ProductRepository from "@thomasfosterau/effect-biz-catalogue/ProductRepository";
 * import * as UnitRepository from "@thomasfosterau/effect-biz-catalogue/UnitRepository";
 *
 * const program = Effect.gen(function* () {
 *   const kits = yield* Kits.Kits;
 *   const exploded = yield* Effect.result(
 *     kits.explode({
 *       variantId: Product.VariantId.make("0190a6e4-1c2d-7abc-8def-000000000001"),
 *       quantity: new Quantity.Quantity({ amount: Decimal.one, unit: Quantity.UnitCode.make("EA") }),
 *     }),
 *   );
 *   return Result.isFailure(exploded) ? exploded.failure.message : exploded.success.length;
 * });
 *
 * const layer = Kits.layer.pipe(
 *   Layer.provide([
 *     ProductRepository.layerMemory,
 *     UnitRepository.layerMemory,
 *     InventoryUsage.layerNone,
 *     Authorization.layerPermissive, // allows everything: give your own policies instead
 *   ]),
 * );
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Authorization.withActor(),
 *     Auth.System.provide("example"),
 *   ),
 * ).then(console.log); // "catalogue.unknown-variant: There is no such variant"
 * ```
 */
export const layer: Layer.Layer<Kits, never, Effect.Services<typeof dependencies>> = Layer.effect(
  Kits,
  Effect.map(dependencies, serviceOf),
);
