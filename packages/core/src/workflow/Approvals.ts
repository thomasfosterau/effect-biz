/**
 * The approvals service: submitting a document, and answering for it.
 *
 * The module that owns the document calls {@link Service.request} in its own
 * command, with what its rules are about: it is not served over HTTP or RPC,
 * because whoever could name the amount could name one that needs nobody. The
 * module then waits for `./ApprovalEvent`'s `Approved` or `Rejected`.
 *
 * A provider keeps the requests. Each command validates its input, asks
 * effect-auth's `Authorizer` (one of {@link actions}), and commits its change
 * with its events. Being allowed to `decide` is not enough to approve something: the
 * request has to wait for the caller, or for somebody who delegated to them.
 *
 * See {@link Approvals} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Tenancy from "../Tenancy.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import type * as ApprovalPolicies from "./ApprovalPolicies.js";
import * as ApprovalRequest from "./ApprovalRequest.js";
import { caller } from "./internal/service.js";

/**
 * The verbs of {@link actions}. `request` and `decide` are for one's own part
 * in a request; `withdraw` and `reassign` are for anybody's.
 */
export type Verb = "request" | "read" | "list" | "decide" | "withdraw" | "reassign";

/** The actions this service authorises, on `ApprovalRequest::"<id>"` or `ApprovalRequest::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"approval-request", Verb> = Authorization.catalogue({
  resource: "approval-request",
  entityType: ApprovalRequest.ENTITY,
  verbs: ["request", "read", "list", "decide", "withdraw", "reassign"],
});

/** What a list fails with. */
type FindError = BizError.Forbidden | BizError.Unavailable | BizError.ValidationError;

/** What changing a request gives. */
type Changed = Effect.Effect<
  ApprovalRequest.Request,
  ApprovalPolicies.CommandError,
  ApprovalPolicies.CallContext
>;

/** The approvals service's shape. */
export interface Service {
  /**
   * Submits a document of the current company's for approval, on the caller's
   * behalf. The first rule of its policy that fits says who has to approve;
   * one that asks for nobody approves it at once, so read the `status`.
   *
   * It is refused when no policy or no rule is for the document
   * (`approval.no-policy`, `approval.no-rule`), when it waits for approval
   * already (`approval.already-pending`), and when a step has nobody who may
   * approve it (`approval.no-approver`). Withdraw the request when the
   * document changes, and submit it again.
   */
  readonly request: (
    input: ApprovalRequest.RequestInput,
  ) => Effect.Effect<
    ApprovalRequest.Request,
    ApprovalPolicies.CreateError,
    ApprovalPolicies.CallContext | Tenancy.CompanyContext
  >;
  /** The request with this id. */
  readonly get: (
    id: ApprovalRequest.RequestId,
  ) => Effect.Effect<
    ApprovalRequest.Request,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    ApprovalPolicies.CallContext
  >;
  /** One page of the requests that match. `document` gives a document's, each with its `history`. */
  readonly find: (
    query: ApprovalRequest.RequestQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<ApprovalRequest.Request>, FindError, ApprovalPolicies.CallContext>;
  /**
   * One page of the requests that wait for the caller, or for somebody who
   * has delegated to them, the oldest first. It takes `decide`.
   */
  readonly pending: (
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<ApprovalRequest.Request>, FindError, ApprovalPolicies.CallContext>;
  /**
   * Approves the caller's part of the current step, and that of everybody
   * who has delegated to them. It is refused to an account the step does not
   * wait for (`approval.not-approver`), and to whoever made the request,
   * unless the policy allows it (`approval.self-approval`).
   */
  readonly approve: (
    id: ApprovalRequest.RequestId,
    input?: ApprovalRequest.ApproveInput,
    version?: number,
  ) => Changed;
  /** Rejects the request, which ends it, whoever else it waits for. It is refused as `approve` is. */
  readonly reject: (
    id: ApprovalRequest.RequestId,
    input: ApprovalRequest.RejectInput,
    version?: number,
  ) => Changed;
  /** Takes a request back. It takes `request` for the caller's own, and `withdraw` for another's. */
  readonly withdraw: (id: ApprovalRequest.RequestId, version?: number) => Changed;
  /**
   * Gives an approver's part of the current step to somebody else, and keeps
   * whose it was. It takes `decide` for the caller's own part, and `reassign`
   * for another's. An escalation keeps the time it had.
   */
  readonly reassign: (
    id: ApprovalRequest.RequestId,
    input: ApprovalRequest.ReassignInput,
    version?: number,
  ) => Changed;
}

/**
 * The approvals service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
 *
 * // Approves the oldest request that waits for whoever calls.
 * const approveNext = Effect.gen(function* () {
 *   const approvals = yield* Approvals.Approvals;
 *   const { items } = yield* approvals.pending({ limit: 1 });
 *   return yield* Effect.forEach(
 *     items,
 *     ({ id }) => approvals.approve(id, { comment: "Go ahead." }),
 *     { concurrency: 1 },
 *   );
 * });
 * console.log(Effect.isEffect(approveNext)); // true
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Approvals extends Context.Service<Approvals, Service>()(
  "@effect-biz/workflow/Approvals",
) {}

/**
 * What a provider writes of {@link Approvals}. It reads the
 * `CurrentPrincipal`, who asks for an approval or answers for it: whether a
 * request waits for them is the provider's to refuse.
 */
export type Implementation = Service;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);

    return {
      request: Effect.fn("Approvals.request")(function* (raw) {
        const input = yield* validated(ApprovalRequest.RequestInput, raw);
        yield* authorize("request", "*");
        return yield* provider.request(input);
      }),
      get: Effect.fn("Approvals.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Approvals.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      pending: Effect.fn("Approvals.pending")(function* (request) {
        yield* authorize("decide", "*");
        return yield* provider.pending(request);
      }),
      approve: Effect.fn("Approvals.approve")(function* (id, raw = {}, version) {
        const input = yield* validated(ApprovalRequest.ApproveInput, raw);
        yield* authorize("decide", id);
        return yield* provider.approve(id, input, version);
      }),
      reject: Effect.fn("Approvals.reject")(function* (id, raw, version) {
        const input = yield* validated(ApprovalRequest.RejectInput, raw);
        yield* authorize("decide", id);
        return yield* provider.reject(id, input, version);
      }),
      withdraw: Effect.fn("Approvals.withdraw")(function* (id, version) {
        const { requestedBy } = yield* provider.get(id);
        yield* authorize(Equal.equals(requestedBy, yield* caller) ? "request" : "withdraw", id);
        return yield* provider.withdraw(id, version);
      }),
      reassign: Effect.fn("Approvals.reassign")(function* (id, raw, version) {
        const input = yield* validated(ApprovalRequest.ReassignInput, raw);
        yield* authorize(Equal.equals(input.from, yield* caller) ? "decide" : "reassign", id);
        return yield* provider.reassign(id, input, version);
      }),
    };
  });
