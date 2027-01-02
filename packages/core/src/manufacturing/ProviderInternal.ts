/**
 * What the package that stores bills of materials shares with this module: the
 * pure decisions that any provider which keeps them itself makes. It is
 * internal and exempt from semver.
 *
 * @module
 */

/** What the commands on a bill of materials decide. */
export * as Rules from "./internal/rules.js";
