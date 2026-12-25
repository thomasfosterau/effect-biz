/**
 * What the package that stores effect-biz's records reads of the catalogue
 * while storage moves out of core. It is internal, exempt from semver, and
 * goes when the move is done.
 *
 * @module
 */

export {
  /** The products some variants are of. */
  productsOf,
  /** Every unit the tenant has. */
  unitsIn,
} from "./internal/reads.js";
