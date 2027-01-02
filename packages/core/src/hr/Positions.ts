/**
 * The position service, which a provider implements: the jobs in a
 * company, and which reports to which.
 *
 * See {@link Positions} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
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
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Position from "./Position.js";

/** What a caller may do with positions. */
export type { Verb };

/**
 * The actions this service authorises, on `Position::"<id>"`, for the host's
 * `AuthorizationModel`. A position says who reports to whom, as a
 * department's head does: give `position:update` with care.
 */
export const actions: Authorization.Catalogue<"position", Verb> = Authorization.catalogue({
  resource: "position",
  entityType: Position.ENTITY,
  verbs,
});

/** The position service's methods. */
export interface Service extends Omit<Crud<Position.Position, Position.PositionId>, "archive"> {
  /** Creates a position in the current company. */
  readonly create: (
    input: Position.CreateInput,
  ) => Effect.Effect<
    Position.Position,
    CommandError | BizError.BusinessRuleViolation,
    CallContext | Tenancy.CompanyContext
  >;
  /** Changes a position. It may not report to itself, through any other (`hr.position-cycle`). */
  readonly update: (
    id: Position.PositionId,
    input: Position.UpdateInput,
    version?: number,
  ) => Effect.Effect<Position.Position, CommandError | BizError.BusinessRuleViolation, CallContext>;
  /** Archives a position, unless somebody who has not left holds it, or another reports to it (`hr.position-in-use`). */
  readonly archive: (
    id: Position.PositionId,
    version?: number,
  ) => Effect.Effect<Position.Position, CommandError | BizError.BusinessRuleViolation, CallContext>;
}

/**
 * The {@link Positions} service.
 *
 * @example
 * ```ts
 * import * as Positions from "@thomasfosterau/effect-biz/hr/Positions";
 *
 * console.log(Positions.actions.action("create")); // "position:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Positions extends Context.Service<Positions, Service>()(
  "@effect-biz/hr/Positions/Positions",
) {}

/** What a provider writes of {@link Positions}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("Positions.create")(function* (raw) {
        const input = yield* validated(Position.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Positions.update")(function* (id, raw, version) {
        const input = yield* validated(Position.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      archive: Effect.fn("Positions.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("Positions.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("Positions.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Positions.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
