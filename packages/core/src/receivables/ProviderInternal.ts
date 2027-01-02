/**
 * What the package that stores receivables shares with this module: the pure
 * decisions that any provider which keeps receivables itself makes. It is
 * internal and exempt from semver.
 *
 * @module
 */

/** What allocations do to receivables, in one unit of work. */
export * as Books from "./internal/books.js";
/** What receivables and allocations come to, by day. */
export * as Rules from "./internal/rules.js";
