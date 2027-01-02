/**
 * What the package that stores parties shares with this module: the pure
 * decisions that any provider which keeps the records itself makes. It is
 * internal and exempt from semver.
 *
 * @module
 */

export {
  /** What a party's own commands decide, a merge included. */
  PartyCommands,
  /** What a profile's own commands decide. */
  ProfileCommands,
} from "./internal/rules.js";
