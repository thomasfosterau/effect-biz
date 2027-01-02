/**
 * The planning service, which a provider implements: it works out what a
 * warehouse is to make and buy for all that is promised of its stock, and what
 * of that which is already ordered should come sooner, later or not at all.
 *
 * See {@link Planning} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type { CallContext, Crud } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import type * as Query from "../Query.js";
import type * as Tenancy from "../Tenancy.js";
import * as PlanningRun from "./PlanningRun.js";
import type { ChangeError } from "./Routings.js";

const verbs = ["run", "apply", "read", "list"] as const;

/** What a caller may do with planning runs. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `PlanningRun::"<id>"` or `PlanningRun::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"planning-run", Verb> = Authorization.catalogue({
  resource: "planning-run",
  entityType: PlanningRun.ENTITY,
  verbs,
});

/**
 * The name of the system principal that reads other modules for a run, and that
 * planned work orders are made and changed as when one is applied: whoever
 * plans may have nothing to do with the stock. The host's policies let it do
 * `warehouse:read`, `stock:read`, `stock-reservation:read`,
 * `incoming-stock:read`, `replenishment-rule:list`, `product:list`,
 * `unit:list` and `supplier-product:list`.
 */
export const NAME = "manufacturing.plan";

type Runs = Crud<
  PlanningRun.PlanningRun,
  PlanningRun.PlanningRunId,
  Query.Query<PlanningRun.PlanningRun>
>;

/** The service's methods. */
export interface Service extends Pick<Runs, "get" | "find"> {
  /**
   * Plans a warehouse of the current company, from today on. It changes no
   * order and no stock. It is refused for a warehouse that is archived or
   * another company's (`manufacturing.warehouse`), when bills make something
   * part of itself (`manufacturing.cycle`), and for a plan of more lines than
   * are kept of one (`manufacturing.too-many-lines`).
   *
   * What alone can't be planned is a line of the plan, and stops nothing else.
   */
  readonly run: (
    input: PlanningRun.RunInput,
  ) => Effect.Effect<PlanningRun.PlanningRun, ChangeError, CallContext | Tenancy.CompanyContext>;
  /**
   * Plans the work orders that a run says to make. They name the run as their
   * `origin`, and stay planned until somebody releases them. Those of earlier
   * runs that nobody has changed or released are changed into what this one
   * says, and cancelled when nothing needs them; every other order stays as it
   * is. What is to be bought goes on to purchasing, where the host has it do
   * so.
   *
   * Each order commits by itself. When one fails, those before it stay, and
   * applying the run again goes on with the rest. It is refused once the
   * warehouse is planned again, or somebody changed or released a work order
   * of it since (`manufacturing.superseded`): run it again, and apply that.
   */
  readonly apply: (
    id: PlanningRun.PlanningRunId,
  ) => Effect.Effect<PlanningRun.PlanningRun, ChangeError, CallContext>;
  /** One page of what a run says to do. It takes `planning-run:read` on the run. */
  readonly lines: (
    id: PlanningRun.PlanningRunId,
    query?: PlanningRun.PlanLineQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<PlanningRun.PlanLine>,
    Effect.Error<ReturnType<Runs["get"]>> | Effect.Error<ReturnType<Runs["find"]>>,
    CallContext
  >;
}

/**
 * The {@link Planning} service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
 * import * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";
 *
 * // Plans a warehouse, and gives the first of what to make and to buy, the soonest first.
 * export const plan = Effect.fnUntraced(function* (warehouseId: Location.WarehouseId) {
 *   const planning = yield* Planning.Planning;
 *   const { id } = yield* planning.run({ warehouseId });
 *   const { items } = yield* planning.lines(id, {
 *     in: { kind: ["make", "buy"] },
 *     sort: [{ field: "actBy" }],
 *   });
 *   return items;
 * });
 *
 * console.log(Planning.actions.action("run")); // "planning-run:run"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Planning extends Context.Service<Planning, Service>()(
  "@effect-biz/manufacturing/Planning/Planning",
) {}

/** What a provider writes of {@link Planning}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      run: Effect.fn("Planning.run")(function* (raw) {
        const input = yield* validated(PlanningRun.RunInput, raw);
        yield* authorize("run", "*");
        return yield* provider.run(input);
      }),
      apply: Effect.fn("Planning.apply")(function* (id) {
        yield* authorize("apply", id);
        return yield* provider.apply(id);
      }),
      get: Effect.fn("Planning.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Planning.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      lines: Effect.fn("Planning.lines")(function* (id, query, request) {
        yield* authorize("read", id);
        return yield* provider.lines(id, query, request);
      }),
    };
  });
