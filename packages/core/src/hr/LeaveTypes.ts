/**
 * The leave type service, which a provider implements: the kinds of leave
 * that a company gives.
 *
 * See {@link LeaveTypes} for an example.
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
  guarded,
  type Verb,
  verbs,
} from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as LeaveType from "./LeaveType.js";

/** What a caller may do with leave types. */
export type { Verb };

/** The actions this service authorises, on `LeaveType::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"leave-type", Verb> = Authorization.catalogue({
  resource: "leave-type",
  entityType: LeaveType.ENTITY,
  verbs,
});

/** The leave type service's methods. */
export interface Service extends Crud<LeaveType.LeaveType, LeaveType.LeaveTypeId> {
  /**
   * Creates a leave type of the current company. A code that another has,
   * archived or not, is `AlreadyExists`, and a rule that `LeaveRules` doesn't
   * know a `ValidationError`.
   */
  readonly create: (
    input: LeaveType.CreateInput,
  ) => Effect.Effect<
    LeaveType.LeaveType,
    CommandError | BizError.AlreadyExists,
    CallContext | Tenancy.CompanyContext
  >;
  /** Changes a leave type. What was recorded of it stays as it is. */
  readonly update: (
    id: LeaveType.LeaveTypeId,
    input: LeaveType.UpdateInput,
    version?: number,
  ) => Effect.Effect<LeaveType.LeaveType, CommandError, CallContext>;
}

/**
 * The {@link LeaveTypes} service.
 *
 * @example
 * ```ts
 * import * as LeaveTypes from "@thomasfosterau/effect-biz/hr/LeaveTypes";
 *
 * console.log(LeaveTypes.actions.action("create")); // "leave-type:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class LeaveTypes extends Context.Service<LeaveTypes, Service>()(
  "@effect-biz/hr/LeaveTypes/LeaveTypes",
) {}

/** What a provider writes of {@link LeaveTypes}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      ...guarded("LeaveTypes", authorize, provider),
      create: Effect.fn("LeaveTypes.create")(function* (raw) {
        const input = yield* validated(LeaveType.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("LeaveTypes.update")(function* (id, raw, version) {
        const input = yield* validated(LeaveType.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
    };
  });
