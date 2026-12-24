/**
 * The approvals' services over `effect/rpc`: the policies, answering
 * requests, and delegating. `Approvals.request` is not served: the module that
 * owns a document submits it.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Api from "@thomasfosterau/effect-biz/Api";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as ApprovalPolicy from "./ApprovalPolicy.js";
import * as ApprovalRequest from "./ApprovalRequest.js";
import * as Delegation from "./Delegation.js";
import * as Internal from "./internal/api.js";

const { PolicyId: policyId, Policy } = ApprovalPolicy;
const { RequestId: requestId, Request } = ApprovalRequest;
const { DelegationId: delegationId } = Delegation;
const error = Api.Errors;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** Every command and query of `ApprovalPolicies`, `Approvals` and `Delegations`, but `Approvals.request`. */
export const ApprovalRpcs = RpcGroup.make(
  Rpc.make("policy.create", { payload: ApprovalPolicy.CreateInput, success: Policy, error }),
  Rpc.make("policy.get", { payload: { id: policyId }, success: Policy, error }),
  Rpc.make("policy.list", {
    payload: Internal.ListPolicies,
    success: Api.page(Policy),
    error,
  }),
  Rpc.make("policy.update", {
    payload: { id: policyId, input: ApprovalPolicy.UpdateInput, version },
    success: Policy,
    error,
  }),
  Rpc.make("policy.archive", { payload: { id: policyId, version }, success: Policy, error }),
  Rpc.make("policy.restore", { payload: { id: policyId, version }, success: Policy, error }),
  Rpc.make("request.get", { payload: { id: requestId }, success: Request, error }),
  Rpc.make("request.list", {
    payload: Internal.SearchRequests,
    success: Api.page(Request),
    error,
  }),
  Rpc.make("request.pending", {
    payload: Internal.PageRequest,
    success: Api.page(Request),
    error,
  }),
  Rpc.make("request.approve", {
    payload: { id: requestId, input: ApprovalRequest.ApproveInput, version },
    success: Request,
    error,
  }),
  Rpc.make("request.reject", {
    payload: { id: requestId, input: ApprovalRequest.RejectInput, version },
    success: Request,
    error,
  }),
  Rpc.make("request.withdraw", { payload: { id: requestId, version }, success: Request, error }),
  Rpc.make("request.reassign", {
    payload: { id: requestId, input: ApprovalRequest.ReassignInput, version },
    success: Request,
    error,
  }),
  Rpc.make("delegation.create", {
    payload: Delegation.CreateInput,
    success: Delegation.Delegation,
    error,
  }),
  Rpc.make("delegation.list", {
    payload: Internal.SearchDelegations,
    success: Api.page(Delegation.Delegation),
    error,
  }),
  Rpc.make("delegation.end", {
    payload: { id: delegationId, version },
    success: Delegation.Delegation,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("approvals.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link ApprovalRpcs}.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as ApprovalRpc from "@thomasfosterau/effect-biz-workflow/Rpc";
 *
 * // Give it the three services, a protocol, and an `Api.RequestContext` of
 * // your own that names the caller's principal.
 * export const Server = RpcServer.layer(ApprovalRpc.ApprovalRpcs).pipe(
 *   Layer.provide(ApprovalRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(ApprovalRpc.ApprovalRpcs.requests.has("approvals.request.approve")); // true
 * ```
 */
export const layer = ApprovalRpcs.toLayer({
  "approvals.policy.create": (input) => Internal.withPolicies((policies) => policies.create(input)),
  "approvals.policy.get": ({ id }) => Internal.withPolicies((policies) => policies.get(id)),
  "approvals.policy.list": ({ query, page }) =>
    Internal.withPolicies((policies) => policies.find(query, page)),
  "approvals.policy.update": (payload) =>
    Internal.withPolicies((policies) =>
      policies.update(payload.id, payload.input, payload.version),
    ),
  "approvals.policy.archive": (payload) =>
    Internal.withPolicies((policies) => policies.archive(payload.id, payload.version)),
  "approvals.policy.restore": (payload) =>
    Internal.withPolicies((policies) => policies.restore(payload.id, payload.version)),
  "approvals.request.get": ({ id }) => Internal.withApprovals((approvals) => approvals.get(id)),
  "approvals.request.list": Internal.findRequests,
  "approvals.request.pending": (page) =>
    Internal.withApprovals((approvals) => approvals.pending(page)),
  "approvals.request.approve": (payload) =>
    Internal.withApprovals((approvals) =>
      approvals.approve(payload.id, payload.input, payload.version),
    ),
  "approvals.request.reject": (payload) =>
    Internal.withApprovals((approvals) =>
      approvals.reject(payload.id, payload.input, payload.version),
    ),
  "approvals.request.withdraw": (payload) =>
    Internal.withApprovals((approvals) => approvals.withdraw(payload.id, payload.version)),
  "approvals.request.reassign": (payload) =>
    Internal.withApprovals((approvals) =>
      approvals.reassign(payload.id, payload.input, payload.version),
    ),
  "approvals.delegation.create": (input) =>
    Internal.withDelegations((delegations) => delegations.create(input)),
  "approvals.delegation.list": Internal.findDelegations,
  "approvals.delegation.end": (payload) =>
    Internal.withDelegations((delegations) => delegations.end(payload.id, payload.version)),
});
