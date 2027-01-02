/**
 * The approval policy service: saying which documents of a company need
 * approval, and whose.
 *
 * A provider keeps the policies. Each command validates its input, asks
 * effect-auth's `Authorizer` (one of {@link actions}), and commits its change
 * with its event (`./ApprovalEvent`).
 *
 * See {@link ApprovalPolicies} for an example.
 *
 * @module
 */

import type * as Actor from "../Actor.js";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import type * as Query from "../Query.js";
import type * as Tenancy from "../Tenancy.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as ApprovalPolicy from "./ApprovalPolicy.js";

/** What every call of this module's services needs: whose data it is about, and who makes it. */
export type CallContext =
  | Tenancy.TenantContext
  | Actor.CurrentActor
  | Auth.Authorizer.CurrentPrincipal;

/** What entering something new fails with. */
export type CreateError =
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.ValidationError
  | BizError.ConcurrencyConflict
  | BizError.BusinessRuleViolation;

/** What a command on something stored fails with. */
export type CommandError = CreateError | BizError.NotFound | BizError.InvalidTransition;

/** The verbs of {@link actions}. */
export type Verb = "create" | "read" | "list" | "update" | "archive" | "restore";

/** The actions this service authorises, on `ApprovalPolicy::"<id>"` or `ApprovalPolicy::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"approval-policy", Verb> = Authorization.catalogue({
  resource: "approval-policy",
  entityType: ApprovalPolicy.ENTITY,
  verbs: ["create", "read", "list", "update", "archive", "restore"],
});

/** The policy service's shape. */
export interface Service {
  /**
   * Creates a policy for the current company. It has one for each type of
   * document (`approval.policy-exists`).
   */
  readonly create: (
    input: ApprovalPolicy.CreateInput,
  ) => Effect.Effect<ApprovalPolicy.Policy, CreateError, CallContext | Tenancy.CompanyContext>;
  /** The policy with this id, archived or not. */
  readonly get: (
    id: ApprovalPolicy.PolicyId,
  ) => Effect.Effect<
    ApprovalPolicy.Policy,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    CallContext
  >;
  /** One page of the tenant's policies: `eq: { companyId }` for a company's. */
  readonly find: (
    query: Query.Query<ApprovalPolicy.Policy>,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<ApprovalPolicy.Policy>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    CallContext
  >;
  /** Changes the policy, for the requests that come after. */
  readonly update: (
    id: ApprovalPolicy.PolicyId,
    input: ApprovalPolicy.UpdateInput,
    version?: number,
  ) => Effect.Effect<ApprovalPolicy.Policy, CommandError, CallContext>;
  /**
   * Archives the policy. Its type of document can't be submitted until there
   * is another; what waits for approval goes on.
   */
  readonly archive: (
    id: ApprovalPolicy.PolicyId,
    version?: number,
  ) => Effect.Effect<ApprovalPolicy.Policy, CommandError, CallContext>;
  /** Restores an archived policy, unless another took its place (`approval.policy-exists`). */
  readonly restore: (
    id: ApprovalPolicy.PolicyId,
    version?: number,
  ) => Effect.Effect<ApprovalPolicy.Policy, CommandError, CallContext>;
}

/**
 * The policy service.
 *
 * @example
 * ```ts
 * import { Duration, Effect } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
 *
 * const below = Decimal.make("1000");
 *
 * // Small orders need nobody; the rest need the buyer's manager, or the CFO after three days.
 * const setPolicy = ApprovalPolicies.ApprovalPolicies.use((policies) =>
 *   policies.create({
 *     documentType: "PurchaseOrder",
 *     rules: [
 *       { name: "small", when: { amount: { currency: Currency.make("AUD"), below } }, steps: [] },
 *       {
 *         name: "the rest",
 *         steps: [
 *           {
 *             name: "Manager",
 *             approvers: { kind: "manager" },
 *             escalation: { after: Duration.days(3), to: [{ type: "User", id: "cfo" }] },
 *           },
 *         ],
 *       },
 *     ],
 *   }),
 * );
 * console.log(Effect.isEffect(setPolicy)); // true
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class ApprovalPolicies extends Context.Service<ApprovalPolicies, Service>()(
  "@effect-biz/workflow/ApprovalPolicies",
) {}

/** What a provider writes of {@link ApprovalPolicies}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);

    return {
      get: Effect.fn("ApprovalPolicies.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("ApprovalPolicies.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      archive: Effect.fn("ApprovalPolicies.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("ApprovalPolicies.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      create: Effect.fn("ApprovalPolicies.create")(function* (raw) {
        const input = yield* validated(ApprovalPolicy.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("ApprovalPolicies.update")(function* (id, raw, version) {
        const input = yield* validated(ApprovalPolicy.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
    };
  });
