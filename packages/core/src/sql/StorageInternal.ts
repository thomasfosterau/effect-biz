/**
 * What the package that stores effect-biz's records shares with this module
 * while storage moves out of core. It is internal, exempt from semver, and
 * goes when the move is done.
 *
 * @module
 */

export {
  /** Fails with `BizError.Unavailable` for a `SqlError` that is an outage, and dies with any other. */
  raise,
} from "./internal/sqlFailure.js";
