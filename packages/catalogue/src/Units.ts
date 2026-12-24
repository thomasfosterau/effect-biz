/**
 * The unit service: the units a tenant adds to the standard ones, and
 * converting quantities between them.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./UnitEvent`) in
 * one unit of work.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import type * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import type * as Parties from "@thomasfosterau/effect-biz-party/Parties";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { unitsIn } from "./internal/reads.js";
import {
  type Crud,
  crud,
  patched,
  toolkit,
  validated,
  type Verb,
  verbs,
} from "./internal/service.js";
import type * as Product from "./Product.js";
import * as ProductRepository from "./ProductRepository.js";
import * as Unit from "./Unit.js";
import * as UnitEvent from "./UnitEvent.js";
import * as UnitRepository from "./UnitRepository.js";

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
 * @effect-expect-leaking CurrentPrincipal
 */
export class Units extends Context.Service<Units, Service>()("@effect-biz-catalogue/Units/Units") {}

const dependencies = Effect.all(
  {
    units: Effect.service(UnitRepository.UnitRepository),
    products: Effect.service(ProductRepository.ProductRepository),
    tools: toolkit,
  },
  { concurrency: 1 },
);

const serviceOf = ({ units, products, tools }: Effect.Success<typeof dependencies>): Service => {
  const { authorize, transact, insert, change, generate, ...common } = crud(tools, {
    entity: Unit.ENTITY,
    actions,
    repository: units,
    events: UnitEvent,
    payload: ({ id }: Unit.Unit) => ({ unitId: id }),
  });
  return {
    ...common,
    create: Effect.fn("Units.create")(function* (raw) {
      const input = yield* validated(Unit.CreateInput, raw);
      yield* authorize("create", "*");
      const id = yield* generate(Unit.UnitId);
      return yield* transact(
        Effect.gen(function* () {
          if (HashMap.has(yield* unitsIn(units), input.code)) {
            return yield* new BizError.AlreadyExists({ entity: Unit.ENTITY, key: input.code });
          }
          return yield* insert(new Unit.Unit({ ...input, id, audit: yield* Audit.created }));
        }),
      );
    }),
    update: Effect.fn("Units.update")(function* (id, raw, version) {
      const input = yield* validated(Unit.UpdateInput, raw);
      yield* authorize("update", id);
      return yield* change(id, Option.fromUndefinedOr(version), (unit) =>
        Effect.succeed(new Unit.Unit(patched(unit, input))),
      );
    }),
    all: Effect.gen(function* () {
      yield* authorize("list", "*");
      const every = yield* unitsIn(units, "exclude");
      return Arr.fromIterable(HashMap.values(every));
    }).pipe(Effect.withSpan("Units.all")),
    convert: Effect.fn("Units.convert")(function* (quantity, to, { productId, rounding } = {}) {
      yield* authorize("list", "*");
      const known = yield* unitsIn(units);
      const packaging = productId === undefined ? undefined : yield* products.get(productId);
      return yield* Effect.fromResult(
        Unit.convert(known, quantity, to, {
          ...(packaging !== undefined && { packaging }),
          ...(rounding !== undefined && { rounding }),
        }),
      );
    }),
  };
};

/**
 * The {@link Units} service.
 *
 * @example
 * ```ts
 * import { BigDecimal, Effect, Layer } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as ProductRepository from "@thomasfosterau/effect-biz-catalogue/ProductRepository";
 * import * as UnitRepository from "@thomasfosterau/effect-biz-catalogue/UnitRepository";
 * import * as Units from "@thomasfosterau/effect-biz-catalogue/Units";
 *
 * const code = (text: string) => Quantity.UnitCode.make(text);
 *
 * const program = Effect.gen(function* () {
 *   const units = yield* Units.Units;
 *   yield* units.create({
 *     code: code("BOLT"),
 *     name: "bolt of cloth",
 *     category: "length",
 *     factor: Decimal.make("36.576"),
 *     decimals: 2,
 *   });
 *   const bolts = new Quantity.Quantity({ amount: Decimal.make("2.5"), unit: code("BOLT") });
 *   return BigDecimal.format((yield* units.convert(bolts, code("MTR"))).amount);
 * });
 *
 * const layer = Units.layer.pipe(
 *   Layer.provide([
 *     UnitRepository.layerMemory,
 *     ProductRepository.layerMemory,
 *     UnitOfWork.layerMemory,
 *     EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
 *     Authorization.layerPermissive, // allows everything: give your own policies instead
 *   ]),
 *   Layer.provide(Id.layer),
 * );
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Authorization.withActor(),
 *     Auth.System.provide("example"),
 *   ),
 * ).then(console.log); // "91.44"
 * ```
 */
export const layer: Layer.Layer<Units, never, Effect.Services<typeof dependencies>> = Layer.effect(
  Units,
  Effect.map(dependencies, serviceOf),
);
