/**
 * What the package that stores effect-biz's records shares with workflow. It
 * is internal and exempt from semver.
 *
 * @module
 */

export {
  /** Asks for a document of another module to be approved. */
  approving,
} from "./internal/asking.js";
