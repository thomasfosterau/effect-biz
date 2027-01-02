/**
 * What the package that stores invoices shares with this module: the pure
 * decisions that any provider which keeps them itself makes. It is internal
 * and exempt from semver.
 *
 * @module
 */

/** What the commands on an invoice decide. */
export * as Rules from "./internal/rules.js";

/** What the commands on a credit note decide. */
export * as CreditRules from "./internal/creditRules.js";
