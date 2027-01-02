/**
 * What the package that stores bills shares with this module: the pure
 * decisions that any provider which keeps the bills itself makes. It is
 * internal and exempt from semver.
 *
 * @module
 */

/** What the commands on a bill decide. */
export * as Rules from "./internal/rules.js";
