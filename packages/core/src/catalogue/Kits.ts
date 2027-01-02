/**
 * The kit service: what a bundle sold as one line is picked as, and how many
 * of it there is stock for.
 *
 * See {@link Kits} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Provider from "../Provider.js";
import * as BizError from "../BizError.js";
import * as Parties from "../party/Parties.js";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { authorizing, validated } from "../internal/service.js";
import * as Kit from "./Kit.js";
import * as Product from "./Product.js";
import * as Products from "./Products.js";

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
 * @example
 * ```ts
 * import * as Kits from "@thomasfosterau/effect-biz/catalogue/Kits";
 *
 * console.log(Kits.Kits.key); // "@effect-biz/catalogue/Kits/Kits"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Kits extends Context.Service<Kits, Service>()("@effect-biz/catalogue/Kits/Kits") {}

/** What a provider writes of {@link Kits}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, Products.actions);
    return {
      explode: Effect.fn("Kits.explode")(function* (raw) {
        const request = yield* validated(Kit.ExplodeRequest, raw);
        yield* authorize("list", "*");
        return yield* provider.explode(request);
      }),
      available: Effect.fn("Kits.available")(function* (variantId, selections) {
        yield* authorize("list", "*");
        return yield* provider.available(variantId, selections);
      }),
    };
  });
