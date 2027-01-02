/**
 * What the package that stores point of sale shares with this module: the
 * pure decisions that any provider which keeps shifts itself makes. It is
 * internal and exempt from semver.
 *
 * @module
 */

/** What happens to a shift, and the rules of this module that a command breaks. */
export * as Tills from "./internal/tills.js";

/** What happens to a gift card or a store credit. */
export * as Values from "./internal/values.js";
