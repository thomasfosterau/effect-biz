/**
 * The delegation service: letting somebody answer for an approver who is
 * away.
 *
 * A provider keeps the delegations. Each command validates its input, asks
 * effect-auth's `Authorizer` (one of {@link actions}), and commits its change
 * with its event (`./ApprovalEvent`).
 *
 * See {@link Delegations} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import type * as Account from "./Account.js";
import type * as ApprovalPolicies from "./ApprovalPolicies.js";
import * as Delegation from "./Delegation.js";
import { caller } from "./internal/service.js";

/** The verbs of {@link actions}: `delegate` is for one's own approvals, `manage` for anybody's. */
export type Verb = "delegate" | "manage" | "list";

/** The actions this service authorises, on `ApprovalDelegation::"<id>"` or `ApprovalDelegation::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"approval-delegation", Verb> =
  Authorization.catalogue({
    resource: "approval-delegation",
    entityType: Delegation.ENTITY,
    verbs: ["delegate", "manage", "list"],
  });

/** The delegation service's shape. */
export interface Service {
  /**
   * Lets an account answer for an approver, from now or `startsAt`. It takes
   * `delegate` for the caller's own approvals, and `manage` for another's.
   * The delegate needs `approval-request:decide` of their own, and what is
   * delegated to them they can't delegate on.
   */
  readonly create: (
    input: Delegation.CreateInput,
  ) => Effect.Effect<
    Delegation.Delegation,
    | BizError.Forbidden
    | BizError.Unavailable
    | BizError.ValidationError
    | BizError.ConcurrencyConflict,
    ApprovalPolicies.CallContext
  >;
  /** Ends a delegation now; one that is over stays as it is. It takes what `create` does. */
  readonly end: (
    id: Delegation.DelegationId,
    version?: number,
  ) => Effect.Effect<
    Delegation.Delegation,
    ApprovalPolicies.CommandError,
    ApprovalPolicies.CallContext
  >;
  /** One page of the tenant's delegations that match. */
  readonly find: (
    query: Delegation.DelegationQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Delegation.Delegation>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    ApprovalPolicies.CallContext
  >;
}

/**
 * The delegation service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Delegations from "@thomasfosterau/effect-biz/workflow/Delegations";
 *
 * // Lee answers for whoever calls, until the delegation is ended.
 * const goOnLeave = Delegations.Delegations.use((delegations) =>
 *   delegations.create({ to: { type: "User", id: "lee" } }),
 * );
 * console.log(Effect.isEffect(goOnLeave)); // true
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Delegations extends Context.Service<Delegations, Service>()(
  "@effect-biz/workflow/Delegations",
) {}

/** A delegation as it is made: whoever it is of, and when it holds, filled in. */
export type Fields = Pick<Delegation.Delegation, "from" | "to" | "startsAt" | "endsAt">;

/** What a provider writes of {@link Delegations}. */
export interface Implementation extends Omit<Provider.Methods<Service>, "create"> {
  /** Stores a delegation that was checked. */
  readonly create: (fields: Fields) => ReturnType<Provider.Methods<Service>["create"]>;
  /** Whose approvals a delegation is for, which says what ending it takes. */
  readonly approverOf: (
    id: Delegation.DelegationId,
  ) => Effect.Effect<
    Account.Account,
    BizError.Unavailable | BizError.NotFound,
    Tenancy.TenantContext
  >;
}

/** Refuses a delegation to oneself, and one that is over before it begins. */
const check = ({ from, to, startsAt, endsAt }: Fields) => {
  if (Equal.equals(from, to)) {
    return Effect.fail(BizError.invalid(["to"], "Nobody answers for themselves"));
  }
  return Option.exists(endsAt, DateTime.isLessThanOrEqualTo(startsAt))
    ? Effect.fail(BizError.invalid(["endsAt"], "It must end after it starts"))
    : Effect.void;
};

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);

    const authorizeFor = Effect.fnUntraced(function* (from: Account.Account, id: string) {
      yield* authorize(Equal.equals(from, yield* caller) ? "delegate" : "manage", id);
    });

    return {
      create: Effect.fn("Delegations.create")(function* (raw) {
        const input = yield* validated(Delegation.CreateInput, raw);
        const from = input.from ?? (yield* caller);
        yield* authorizeFor(from, "*");
        const fields = {
          from,
          to: input.to,
          startsAt: input.startsAt ?? (yield* DateTime.now),
          endsAt: Option.fromUndefinedOr(input.endsAt),
        };
        yield* check(fields);
        return yield* provider.create(fields);
      }),
      end: Effect.fn("Delegations.end")(function* (id, version) {
        yield* authorizeFor(yield* provider.approverOf(id), id);
        return yield* provider.end(id, version);
      }),
      find: Effect.fn("Delegations.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
