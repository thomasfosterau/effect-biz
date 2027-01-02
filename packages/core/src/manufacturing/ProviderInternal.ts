/**
 * What the package that stores manufacturing shares with this module: the
 * pure decisions that any provider which keeps them itself makes. It is
 * internal and exempt from semver.
 *
 * @module
 */

/** What is made and bought of what a plan says. */
export * as Applying from "./internal/applying.js";
/** What it costs to make something. */
export * as Costing from "./internal/costing.js";
/** What the commands on forecasts and lot sizes decide. */
export * as Demand from "./internal/demand.js";
/** What the commands that do the work of an order decide, and what they move. */
export * as Doing from "./internal/doing.js";
/** What making something takes, and where something is used. */
export * as Exploding from "./internal/explosion.js";
/** What the commands on a work order decide, and what it asks of inventory. */
export * as Ordering from "./internal/ordering.js";
/** What a warehouse is to make and buy, from a snapshot of all that bears on it. */
export * as Planned from "./internal/planning.js";
/** What bills of materials and routings have in common: each is a revision, in effect from a day. */
export * as Revisions from "./internal/revisions.js";
/** What the commands on a routing and on a work centre decide. */
export * as RoutingRules from "./internal/routing.js";
/** What the commands on a bill of materials decide. */
export * as Rules from "./internal/rules.js";
/** What a work order costs, beside the stock that inventory values. */
export * as Spending from "./internal/spending.js";
/** When the work of a routing is done, and what that leaves work centres to do. */
export * as Scheduling from "./internal/scheduling.js";
