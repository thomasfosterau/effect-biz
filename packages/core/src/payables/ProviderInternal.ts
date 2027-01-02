/**
 * What the package that stores payables shares with this module: the pure
 * decisions that any provider which keeps payables itself makes. It is
 * internal and exempt from semver.
 *
 * @module
 */

/** What happens to a payable, and what payables come to. */
export * as Rules from "./internal/rules.js";

/** What happens to a payee's account. */
export * as Accounts from "./internal/accounts.js";

/** What a payment batch is made of, and what happens to it. */
export * as Batches from "./internal/batches.js";
