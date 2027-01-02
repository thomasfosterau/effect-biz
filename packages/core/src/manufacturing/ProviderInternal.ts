/**
 * What the package that stores bills of materials shares with this module: the
 * pure decisions that any provider which keeps them itself makes. It is
 * internal and exempt from semver.
 *
 * @module
 */

/** What it costs to make something. */
export * as Costing from "./internal/costing.js";
/** What making something takes, and where something is used. */
export * as Exploding from "./internal/explosion.js";
/** What the commands on a bill of materials decide. */
export * as Rules from "./internal/rules.js";
