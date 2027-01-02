/**
 * What the package that stores the catalogue shares with this module: the
 * pure decisions that any provider which keeps products and prices itself
 * makes. It is internal and exempt from semver.
 *
 * @module
 */

export {
  /** The pricing engine: what a quote comes to, from what was read for it. */
  Engine,
  /** What a kit is picked as. */
  Kitting,
  /** The combinations of a product's axes. */
  Variants,
} from "./internal/rules.js";
export {
  /** A rule of the module that a command would break. */
  violation,
} from "./internal/violation.js";
