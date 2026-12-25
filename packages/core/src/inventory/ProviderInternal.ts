/**
 * What the package that stores inventory shares with this module: the pure
 * decisions that any provider which keeps stock itself makes. It is internal
 * and exempt from semver.
 *
 * @module
 */

export {
  /** What stock is worth, as it comes and goes. */
  Costing,
  /** What each shipment is to take of what is set aside. */
  Picking,
} from "./internal/rules.js";
export {
  /** A rule of the module that a command would break. */
  violation,
} from "./internal/service.js";
