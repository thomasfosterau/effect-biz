/**
 * What the package that stores the CRM shares with this module: the pure
 * decisions that any provider which keeps the records itself makes. It is
 * internal and exempt from semver.
 *
 * @module
 */

export {
  /** What an activity's own commands decide. */
  ActivityCommands,
  /** What a consent's own commands decide. */
  ConsentCommands,
  /** What a lead gives the parties it becomes. */
  Converting,
  /** What a lead's own commands decide. */
  LeadCommands,
  /** Who a segment's criteria hold. */
  Membership,
  /** What an opportunity's own commands decide. */
  OpportunityCommands,
  /** What a pipeline's own commands decide. */
  PipelineCommands,
  /** What a segment's own commands decide. */
  SegmentCommands,
} from "./internal/rules.js";
