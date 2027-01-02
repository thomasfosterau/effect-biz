/**
 * What the package that stores purchasing shares with this module: the pure
 * decisions that any provider which keeps the documents itself makes. It is
 * internal and exempt from semver.
 *
 * @module
 */

export {
  /** A policy that keeps some places more than money needs. */
  fine,
  /** What a line comes to, rounded to its currency. */
  lineTotal,
  /** What one costs once the discount is off, exactly. */
  netPriceOf,
  /** What some amounts of one currency come to. */
  totalOf,
} from "./internal/amounts.js";
export {
  /** What an approval's end does to what waits for it. */
  Approving,
  /** What the commands on an order decide. */
  Orders,
  /** What the commands on a request for quotation decide. */
  Quoting,
  /** What the commands on a requisition decide. */
  Requisitions,
  /** What the commands on a return to a supplier decide. */
  Returns,
} from "./internal/rules.js";
export {
  /** A rule of the module that a command would break. */
  violation,
} from "./internal/service.js";
