/**
 * What a provider's package shares with core's own services: helpers that
 * any provider of a module may use. It is internal and exempt from semver.
 *
 * It needs effect-auth, as `./Provider` does.
 *
 * @module
 */

export {
  /** The fields of an entity or a value, as a plain record. */
  fieldsOf,
} from "./internal/copying.js";
export {
  /** What a plain entity's commands are written with, and the methods they all have. */
  lifecycle,
  /** What {@link lifecycle} needs besides the repository. */
  lifecycleTools,
  /** An entity's fields, with those a command gave in place of its own. */
  patched,
} from "./internal/crud.js";
export {
  /** Changes a stored document of a company, in one unit of work. */
  changer,
  /** What a decision comes to: the document as it is next, and what happened to it. */
  type Decided,
  /** Reads and writes documents of one kind, each write with its events. */
  documents,
  /** Every item of a paged read. */
  everyPage,
  /** Refuses a command that a document's state does not allow. */
  expecting,
  /** An event with its payload. */
  happened,
  /** An event that waits for the version its document is stored at. */
  type Happened,
  /** Fails when a condition holds. */
  refuseIf,
  /** The date that a moment falls on in the company's time zone. */
  dateAt,
  /** The moment that a date begins at in the company's time zone. */
  startOf,
  /** The date it is in the company's time zone. */
  todayAt,
} from "./internal/service.js";
