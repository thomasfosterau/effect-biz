/**
 * What the package that stores tickets shares with this module: the pure
 * decisions that any provider which keeps the tickets itself makes. It is
 * internal and exempt from semver.
 *
 * @module
 */

export {
  /** What starts, stops and ends a ticket's clocks. */
  Clocks,
  /** What a ticket's own commands decide. */
  Commands,
  /** Whose turn a ticket is in a queue. */
  Turns,
} from "./internal/rules.js";
export {
  /** A ticket as effect-auth decides on it. */
  entityOf,
} from "./internal/scope.js";
export {
  /** A message as its customer sees it. */
  messageView,
  /** A ticket as its customer sees it. */
  ticketView,
} from "./internal/views.js";
