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

export * as Engine from "./Engine.js";
export * as Step from "./Step.js";
export * as TenantWorkflow from "./TenantWorkflow.js";
export * as WorkflowScope from "./WorkflowScope.js";
export * as WorkflowSubscriber from "./WorkflowSubscriber.js";
