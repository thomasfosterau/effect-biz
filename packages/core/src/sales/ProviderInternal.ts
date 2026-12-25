/**
 * What the package that stores sales shares with this module: the pure
 * decisions that any provider which keeps the documents itself makes. It is
 * internal and exempt from semver.
 *
 * @module
 */

export {
  /** What amounts of money come to, rounded as a company does. */
  Amounts,
  /** What an order is asked to be invoiced for, and credited. */
  Billing,
  /** What the lines of quotations and orders have in common. */
  Documents,
  /** What a draft wants of its lines, and what staff change of their prices. */
  Drafting,
  /** What of an order may be invoiced. */
  Invoices,
  /** What the commands on an order decide. */
  Orders,
  /** What the commands on a return decide, of it and of its order. */
  Returns,
} from "./internal/rules.js";
export type {
  /** What a new quotation or order is given of its header and lines. */
  CreateInput,
  /** What quotations and orders both have. */
  Document,
  /** What to change of the header of a draft. */
  UpdateInput,
} from "./internal/fields.js";
export {
  /** The fields that quotations and orders both have. */
  documentFields,
  /** An opportunity of the CRM's, which sales names and never reads. */
  OpportunityId,
} from "./internal/fields.js";
export {
  /** A rule of the module that a command would break. */
  violation,
} from "./internal/service.js";
