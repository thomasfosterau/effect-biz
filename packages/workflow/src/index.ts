/**
 * Durable workflows for effect-biz. See {@link name} for an example.
 *
 * @module
 */

/**
 * The published name of this package, for diagnostics and logging.
 *
 * @example
 * ```ts
 * import { name } from "@thomasfosterau/effect-biz-workflow";
 *
 * console.log(name); // "@thomasfosterau/effect-biz-workflow"
 * ```
 */
export const name = "@thomasfosterau/effect-biz-workflow";

export * as Account from "./Account.js";
export * as ApprovalEvent from "./ApprovalEvent.js";
export * as ApprovalPolicies from "./ApprovalPolicies.js";
export * as ApprovalPolicy from "./ApprovalPolicy.js";
export * as ApprovalPolicyRepository from "./ApprovalPolicyRepository.js";
export * as ApprovalRequest from "./ApprovalRequest.js";
export * as ApprovalRequestRepository from "./ApprovalRequestRepository.js";
export * as ApprovalWorkflow from "./ApprovalWorkflow.js";
export * as Approvals from "./Approvals.js";
export * as Delegation from "./Delegation.js";
export * as DelegationRepository from "./DelegationRepository.js";
export * as Delegations from "./Delegations.js";
export * as Engine from "./Engine.js";
export * as OrgChart from "./OrgChart.js";
export * as Step from "./Step.js";
export * as TenantWorkflow from "./TenantWorkflow.js";
export * as WorkflowScope from "./WorkflowScope.js";
export * as WorkflowSubscriber from "./WorkflowSubscriber.js";
export * as Sql from "./Sql.js";
