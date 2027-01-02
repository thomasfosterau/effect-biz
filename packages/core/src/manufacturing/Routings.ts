/**
 * The routing service, which a provider implements: it drafts routings, puts
 * them into effect and retires them.
 *
 * See {@link Routings} for an example.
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
import type { QuestionError } from "./BillsOfMaterials.js";
import * as LeadTime from "./LeadTime.js";
import * as Routing from "./Routing.js";
import * as WorkLoad from "./WorkLoad.js";

const verbs = [
  "create",
  "read",
  "list",
  "update",
  "activate",
  "retire",
  "archive",
  "restore",
] as const;

/** What a caller may do with routings. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `Routing::"<id>"` or `Routing::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"routing", Verb> = Authorization.catalogue({
  resource: "routing",
  entityType: Routing.ENTITY,
  verbs,
});

/** What a command may fail with. */
export type ChangeError = CommandError | BizError.BusinessRuleViolation;

type Changed = Effect.Effect<Routing.Routing, ChangeError, CallContext>;

type Asked<A> = Effect.Effect<A, QuestionError, CallContext | Tenancy.CompanyContext>;

/**
 * The service's methods. A command given a `version` refuses any other.
 *
 * What a command leaves on a draft is checked, and checked again when it is
 * activated. It is refused for:
 *
 * - a variant that the business does not make (`manufacturing.not-manufacturable`);
 * - a unit that nothing converts to the product's own (`catalogue.undefined-conversion`);
 * - a work centre that is archived or another company's (`manufacturing.work-centre`).
 */
export interface Service extends Omit<
  Crud<Routing.Routing, Routing.RoutingId, Routing.RoutingQuery>,
  "archive" | "restore"
> {
  /**
   * Drafts the current company's next routing of a variant. With `activate` it
   * is put into effect at once, as {@link Service.activate} does, which asks
   * for `routing:activate` too.
   */
  readonly create: (
    input: Routing.CreateInput,
  ) => Effect.Effect<Routing.Routing, ChangeError, CallContext | Tenancy.CompanyContext>;
  /** Changes a draft. */
  readonly update: (id: Routing.RoutingId, input: Routing.UpdateInput, version?: number) => Changed;
  /**
   * Drafts the next revision of a routing, whatever its status, with all that
   * is on it but its days. Asks for `routing:create`, and `read` of the one it
   * is made from.
   */
  readonly revise: (id: Routing.RoutingId, version?: number) => Changed;
  /**
   * Puts a draft into effect, or changes the days that an active one is. It
   * takes over on its first day from the routing that was in effect until
   * then. It is refused without operations (`manufacturing.no-operations`), or
   * with a last day before its first (`manufacturing.days`).
   */
  readonly activate: (
    id: Routing.RoutingId,
    input?: BillOfMaterials.ActivateInput,
    version?: number,
  ) => Changed;
  /**
   * Takes an active routing out of effect, for every day: whichever other one
   * is active on a day is in effect then. To stop using one after a day,
   * activate it `until` then.
   */
  readonly retire: (id: Routing.RoutingId, version?: number) => Changed;
  /** Archives a draft that is not wanted, or an obsolete one. Its revision is not used again. */
  readonly archive: (id: Routing.RoutingId, version?: number) => Changed;
  /** Restores an archived one. */
  readonly restore: (id: Routing.RoutingId, version?: number) => Changed;
  /**
   * How long it takes to make some of a variant in the current company, and
   * which days each operation is done on. Work centres work the days that the
   * host's `HolidayCalendars` says, in the company's country. Asks for
   * `routing:list`. It is refused when nothing says what work the variant takes
   * (`manufacturing.no-routing`), and when the work goes on for more than ten
   * years (`manufacturing.too-long`).
   */
  readonly leadTime: (input: LeadTime.Job) => Asked<LeadTime.LeadTime>;
  /**
   * How much of the current company's work centres some jobs take on each day
   * of a period, and how much each has to give. Asks for `routing:list`. It is
   * refused as {@link Service.leadTime} is.
   */
  readonly load: (input: WorkLoad.LoadInput) => Asked<WorkLoad.WorkLoad>;
}

/**
 * The {@link Routings} service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
 * import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
 * import * as Routings from "@thomasfosterau/effect-biz/manufacturing/Routings";
 * import type * as WorkCentre from "@thomasfosterau/effect-biz/manufacturing/WorkCentre";
 *
 * // Heating the oven takes 20 minutes, and baking 60 loaves another 45.
 * export const bake = Effect.fnUntraced(function* (
 *   loaf: Product.VariantId,
 *   oven: WorkCentre.WorkCentreId,
 * ) {
 *   const routings = yield* Routings.Routings;
 *   const { id } = yield* routings.create({
 *     variantId: loaf,
 *     quantity: new Quantity.Quantity({
 *       amount: Decimal.make("60"),
 *       unit: Quantity.UnitCode.make("EA"),
 *     }),
 *     operations: [
 *       {
 *         code: "BAKE",
 *         workCentreId: oven,
 *         setupMinutes: Decimal.make("20"),
 *         runMinutes: Decimal.make("45"),
 *       },
 *     ],
 *   });
 *   return yield* routings.activate(id);
 * });
 *
 * console.log(Routings.actions.action("activate")); // "routing:activate"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Routings extends Context.Service<Routings, Service>()(
  "@effect-biz/manufacturing/Routings/Routings",
) {}

/** What a provider writes of {@link Routings}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("Routings.create")(function* (raw) {
        const input = yield* validated(Routing.CreateInput, raw);
        yield* authorize("create", "*");
        if (input.activate !== undefined) yield* authorize("activate", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Routings.update")(function* (id, raw, version) {
        const input = yield* validated(Routing.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      revise: Effect.fn("Routings.revise")(function* (id, version) {
        yield* authorize("read", id);
        yield* authorize("create", "*");
        return yield* provider.revise(id, version);
      }),
      activate: Effect.fn("Routings.activate")(function* (id, raw = {}, version) {
        const input = yield* validated(BillOfMaterials.ActivateInput, raw);
        yield* authorize("activate", id);
        return yield* provider.activate(id, input, version);
      }),
      retire: Effect.fn("Routings.retire")(function* (id, version) {
        yield* authorize("retire", id);
        return yield* provider.retire(id, version);
      }),
      archive: Effect.fn("Routings.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("Routings.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("Routings.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Routings.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      leadTime: Effect.fn("Routings.leadTime")(function* (raw) {
        const input = yield* validated(LeadTime.Job, raw);
        yield* authorize("list", "*");
        return yield* provider.leadTime(input);
      }),
      load: Effect.fn("Routings.load")(function* (raw) {
        const input = yield* validated(WorkLoad.LoadInput, raw);
        yield* authorize("list", "*");
        return yield* provider.load(input);
      }),
    };
  });
