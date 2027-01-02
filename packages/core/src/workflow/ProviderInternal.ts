/**
 * What the package that stores effect-biz's records shares with workflow: the
 * pure decisions that any provider which keeps the approvals itself makes,
 * and how a module asks for one. It is internal and exempt from semver.
 *
 * @module
 */

export {
  /** Asks for a document of another module to be approved. */
  approving,
} from "./internal/asking.js";
export {
  /** A process's record, as a provider's repository holds it. */
  entity as processEntity,
  /** The log of the processes, over a provider's repository of them. */
  recording,
} from "./internal/processes.js";
export {
  /** What a delegation's own command decides. */
  Delegating,
  /** What a request's own commands decide. */
  Requests,
} from "./internal/rules.js";
export {
  /** The account whose call it is. */
  caller,
  /** Refuses with a rule's code and reason. */
  refuse,
} from "./internal/service.js";
export {
  /** Names the approvers of a policy's steps. */
  settling,
} from "./internal/steps.js";
