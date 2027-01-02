/**
 * The unit service: the units a tenant adds to the standard ones, and
 * converting quantities between them.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./UnitEvent`) in
 * one unit of work.
 *
 * See {@link Units} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Provider from "../Provider.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as Quantity from "../Quantity.js";
import * as Rounding from "../Rounding.js";
import * as Parties from "../party/Parties.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { authorizing, validated } from "../internal/service.js";
import { type Crud, guarded, type Verb, verbs } from "../internal/crud.js";
import * as Product from "./Product.js";
import * as Unit from "./Unit.js";

/** The actions this service authorises, on `Unit::"<id>"` or `Unit::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"unit", Verb> = Authorization.catalogue({
  resource: "unit",
  entityType: Unit.ENTITY,
  verbs,
});

/** How {@link Service.convert} converts. */
export interface ConvertOptions {
  /** The product whose own conversions come first. */
  readonly productId?: Product.ProductId;
  /** How to round to the unit's decimals; without it, a result with more is refused. */
  readonly rounding?: Rounding.RoundingMode;
}

/** The unit service's shape. `find` returns the units the tenant added. */
export interface Service extends Crud<Unit.Unit, Unit.UnitId> {
  /** Adds a unit. A code that is taken, by a standard unit too, is `AlreadyExists`. */
  readonly create: (
    input: Unit.CreateInput,
  ) => Effect.Effect<
    Unit.Unit,
    | Exclude<Parties.CommandError, BizError.NotFound | BizError.InvalidTransition>
    | BizError.AlreadyExists,
    Parties.CallContext
  >;
  /** Renames the unit, or changes how many decimals it takes. */
  readonly update: (
    id: Unit.UnitId,
    input: Unit.UpdateInput,
    version?: number,
  ) => Effect.Effect<Unit.Unit, Parties.CommandError, Parties.CallContext>;
  /** Every unit to choose from, by code: the standard ones, and the tenant's that are not archived. */
  readonly all: Effect.Effect<
    ReadonlyArray<Unit.Definition>,
    BizError.Forbidden | BizError.Unavailable,
    Parties.CallContext
  >;
  /**
   * A quantity in another unit, as `Unit.convert`: a product's own conversions
   * come first. An archived unit still converts.
   */
  readonly convert: (
    quantity: Quantity.Quantity,
    to: Quantity.UnitCode,
    options?: ConvertOptions,
  ) => Effect.Effect<
    Quantity.Quantity,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
}

/**
 * The unit service.
 *
 * @example
 * ```ts
 * import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
 *
 * console.log(Units.actions.action("create")); // "unit:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Units extends Context.Service<Units, Service>()("@effect-biz/catalogue/Units/Units") {}

/** What a provider writes of {@link Units}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      ...guarded("Units", authorize, provider),
      create: Effect.fn("Units.create")(function* (raw) {
        const input = yield* validated(Unit.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Units.update")(function* (id, raw, version) {
        const input = yield* validated(Unit.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      all: Effect.andThen(authorize("list", "*"), provider.all).pipe(Effect.withSpan("Units.all")),
      convert: Effect.fn("Units.convert")(function* (quantity, to, options) {
        yield* authorize("list", "*");
        return yield* provider.convert(quantity, to, options);
      }),
    };
  });
