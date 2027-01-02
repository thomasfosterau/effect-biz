/**
 * The bills of materials service, which a provider implements: it drafts
 * them, puts them into effect and retires them.
 *
 * See {@link BillsOfMaterials} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type { CallContext, CommandError, Crud } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as BillOfMaterials from "./BillOfMaterials.js";
import * as Explosion from "./Explosion.js";
import type * as RolledUpCost from "./RolledUpCost.js";

const verbs = [
  "create",
  "read",
  "list",
  "update",
  "activate",
  "retire",
  "archive",
  "restore",
  "cost",
] as const;

/** What a caller may do with bills of materials. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `BillOfMaterials::"<id>"` or `BillOfMaterials::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"bill-of-materials", Verb> = Authorization.catalogue({
  resource: "bill-of-materials",
  entityType: BillOfMaterials.ENTITY,
  verbs,
});

/** What a command may fail with. */
export type ChangeError = CommandError | BizError.BusinessRuleViolation;

type Changed = Effect.Effect<BillOfMaterials.BillOfMaterials, ChangeError, CallContext>;

/** What a question about the current company's bills may fail with. */
export type QuestionError =
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.ValidationError
  | BizError.NotFound
  | BizError.BusinessRuleViolation;

type Asked<A> = Effect.Effect<A, QuestionError, CallContext | Tenancy.CompanyContext>;

/**
 * The service's methods. A command given a `version` refuses any other.
 *
 * What a command leaves on a draft is checked, and checked again when it is
 * activated. It is refused for:
 *
 * - a variant that the business does not make (`manufacturing.not-manufacturable`);
 * - a kit among the components or the by-products (`manufacturing.kit`), which is never in stock itself;
 * - a unit that nothing converts to the product's own (`catalogue.undefined-conversion`);
 * - shares of the cost that come to more than all of it (`manufacturing.cost-shares`);
 * - a component that the variant is itself a part of, by way of bills in effect on its first day or later, or for good while it is a draft (`manufacturing.cycle`).
 */
export interface Service extends Omit<
  Crud<
    BillOfMaterials.BillOfMaterials,
    BillOfMaterials.BillOfMaterialsId,
    BillOfMaterials.BillOfMaterialsQuery
  >,
  "archive" | "restore"
> {
  /**
   * Drafts the current company's next bill of a variant. With `activate` it is
   * put into effect at once, as {@link Service.activate} does, which asks for
   * `bill-of-materials:activate` too.
   */
  readonly create: (
    input: BillOfMaterials.CreateInput,
  ) => Effect.Effect<
    BillOfMaterials.BillOfMaterials,
    ChangeError,
    CallContext | Tenancy.CompanyContext
  >;
  /** Changes a draft. */
  readonly update: (
    id: BillOfMaterials.BillOfMaterialsId,
    input: BillOfMaterials.UpdateInput,
    version?: number,
  ) => Changed;
  /**
   * Drafts the next revision of a bill, whatever its status, with all that is
   * on it but its days. Asks for `bill-of-materials:create`, and `read` of the one it is
   * made from.
   */
  readonly revise: (id: BillOfMaterials.BillOfMaterialsId, version?: number) => Changed;
  /**
   * Puts a draft into effect, or changes the days that an active one is. It
   * takes over on its first day from the bill that was in effect until then.
   * It is refused without components (`manufacturing.no-components`), or with
   * a last day before its first (`manufacturing.days`).
   */
  readonly activate: (
    id: BillOfMaterials.BillOfMaterialsId,
    input?: BillOfMaterials.ActivateInput,
    version?: number,
  ) => Changed;
  /**
   * Takes an active bill out of effect, for every day: whichever other one is
   * active on a day is in effect then. To stop using one after a day, activate
   * it `until` then.
   */
  readonly retire: (id: BillOfMaterials.BillOfMaterialsId, version?: number) => Changed;
  /** Archives a draft that is not wanted, or an obsolete one. Its revision is not used again. */
  readonly archive: (id: BillOfMaterials.BillOfMaterialsId, version?: number) => Changed;
  /** Restores an archived one. */
  readonly restore: (id: BillOfMaterials.BillOfMaterialsId, version?: number) => Changed;
  /**
   * What it takes to make some of a variant in the current company, down
   * through the bills that are in effect on a day. Asks for
   * `bill-of-materials:list`. It is refused when nothing says how the variant
   * is made (`manufacturing.no-bill`), for a choice that no bill leaves open
   * (`manufacturing.choice`), and where something would be part of itself
   * (`manufacturing.cycle`).
   */
  readonly explode: (input: Explosion.ExplodeInput) => Asked<Explosion.Explosion>;
  /**
   * Which of the current company's bills that are in effect on a day use a
   * variant, or use something that it goes into. Asks for
   * `bill-of-materials:list`.
   */
  readonly whereUsed: (input: Explosion.WhereUsedInput) => Asked<Explosion.WhereUsed>;
  /**
   * What it costs to make a variant in the current company, in its base
   * currency: what is made costs what its own components and the work of its
   * own routing do, and the rest what the catalogue's `ProductCosts` says. Each
   * setup is shared over the routing's quantity. What has no routing in effect
   * costs its components alone. Asks for `bill-of-materials:cost`. It is
   * refused as {@link Service.explode} is, and when something has no cost
   * (`manufacturing.no-cost`).
   */
  readonly rollUpCost: (input: Explosion.CostInput) => Asked<RolledUpCost.RolledUpCost>;
}

/**
 * The {@link BillsOfMaterials} service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
 * import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
 * import * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
 *
 * const quantity = (amount: string, unit: string) =>
 *   new Quantity.Quantity({ amount: Decimal.make(amount), unit: Quantity.UnitCode.make(unit) });
 *
 * // Ten loaves take six kilograms of flour, from today.
 * export const bake = Effect.fnUntraced(function* (
 *   loaf: Product.VariantId,
 *   flour: Product.VariantId,
 * ) {
 *   const bills = yield* BillsOfMaterials.BillsOfMaterials;
 *   const { id } = yield* bills.create({
 *     variantId: loaf,
 *     quantity: quantity("10", "EA"),
 *     components: [{ variantId: flour, quantity: quantity("6", "KGM") }],
 *   });
 *   return yield* bills.activate(id);
 * });
 *
 * console.log(BillsOfMaterials.actions.action("activate")); // "bill-of-materials:activate"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class BillsOfMaterials extends Context.Service<BillsOfMaterials, Service>()(
  "@effect-biz/manufacturing/BillsOfMaterials/BillsOfMaterials",
) {}

/** What a provider writes of {@link BillsOfMaterials}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("BillsOfMaterials.create")(function* (raw) {
        const input = yield* validated(BillOfMaterials.CreateInput, raw);
        yield* authorize("create", "*");
        if (input.activate !== undefined) yield* authorize("activate", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("BillsOfMaterials.update")(function* (id, raw, version) {
        const input = yield* validated(BillOfMaterials.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      revise: Effect.fn("BillsOfMaterials.revise")(function* (id, version) {
        yield* authorize("read", id);
        yield* authorize("create", "*");
        return yield* provider.revise(id, version);
      }),
      activate: Effect.fn("BillsOfMaterials.activate")(function* (id, raw = {}, version) {
        const input = yield* validated(BillOfMaterials.ActivateInput, raw);
        yield* authorize("activate", id);
        return yield* provider.activate(id, input, version);
      }),
      retire: Effect.fn("BillsOfMaterials.retire")(function* (id, version) {
        yield* authorize("retire", id);
        return yield* provider.retire(id, version);
      }),
      archive: Effect.fn("BillsOfMaterials.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("BillsOfMaterials.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("BillsOfMaterials.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("BillsOfMaterials.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      explode: Effect.fn("BillsOfMaterials.explode")(function* (raw) {
        const input = yield* validated(Explosion.ExplodeInput, raw);
        yield* authorize("list", "*");
        return yield* provider.explode(input);
      }),
      whereUsed: Effect.fn("BillsOfMaterials.whereUsed")(function* (raw) {
        const input = yield* validated(Explosion.WhereUsedInput, raw);
        yield* authorize("list", "*");
        return yield* provider.whereUsed(input);
      }),
      rollUpCost: Effect.fn("BillsOfMaterials.rollUpCost")(function* (raw) {
        const input = yield* validated(Explosion.CostInput, raw);
        yield* authorize("cost", "*");
        return yield* provider.rollUpCost(input);
      }),
    };
  });
