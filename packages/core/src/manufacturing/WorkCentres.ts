/**
 * The work centre service, which a provider implements: where a company does
 * its work, and what an hour of it costs.
 *
 * See {@link WorkCentres} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import {
  type CallContext,
  type CommandError,
  type Crud,
  type Verb,
  verbs,
} from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as WorkCentre from "./WorkCentre.js";

/** What a caller may do with work centres. */
export type { Verb };

/**
 * The actions this service authorises, on `WorkCentre::"<id>"` or
 * `WorkCentre::"*"`, for the host's `AuthorizationModel`. Whoever may read a
 * work centre sees what an hour of it costs.
 */
export const actions: Authorization.Catalogue<"work-centre", Verb> = Authorization.catalogue({
  resource: "work-centre",
  entityType: WorkCentre.ENTITY,
  verbs,
});

/** The work centre service's methods. */
export interface Service extends Crud<WorkCentre.WorkCentre, WorkCentre.WorkCentreId> {
  /**
   * Creates a work centre of the current company. A code that another has,
   * archived or not, is `AlreadyExists`, and a rate that is not in the
   * company's base currency is refused (`manufacturing.currency`).
   */
  readonly create: (
    input: WorkCentre.CreateInput,
  ) => Effect.Effect<
    WorkCentre.WorkCentre,
    CommandError | BizError.AlreadyExists | BizError.BusinessRuleViolation,
    CallContext | Tenancy.CompanyContext
  >;
  /** Changes a work centre. What routings take and cost there follows from now on, for every day. */
  readonly update: (
    id: WorkCentre.WorkCentreId,
    input: WorkCentre.UpdateInput,
    version?: number,
  ) => Effect.Effect<
    WorkCentre.WorkCentre,
    CommandError | BizError.BusinessRuleViolation,
    CallContext
  >;
}

/**
 * The {@link WorkCentres} service.
 *
 * @example
 * ```ts
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as WorkCentres from "@thomasfosterau/effect-biz/manufacturing/WorkCentres";
 *
 * // Two saws that run for 7.6 hours a day.
 * export const addSaws = WorkCentres.WorkCentres.use((centres) =>
 *   centres.create({
 *     code: "SAW",
 *     name: "Saws",
 *     hoursPerDay: Decimal.make("7.6"),
 *     stations: 2,
 *     rates: { labour: Money.make(Decimal.make("45"), Currency.make("AUD")) },
 *   }),
 * );
 *
 * console.log(WorkCentres.actions.action("create")); // "work-centre:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class WorkCentres extends Context.Service<WorkCentres, Service>()(
  "@effect-biz/manufacturing/WorkCentres/WorkCentres",
) {}

/** What a provider writes of {@link WorkCentres}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("WorkCentres.create")(function* (raw) {
        const input = yield* validated(WorkCentre.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("WorkCentres.update")(function* (id, raw, version) {
        const input = yield* validated(WorkCentre.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      archive: Effect.fn("WorkCentres.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("WorkCentres.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("WorkCentres.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("WorkCentres.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
