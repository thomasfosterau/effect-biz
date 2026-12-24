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
  /** An entity's fields, with those a command gave in place of its own. */
  patched,
} from "./internal/crud.js";
export {
  /** Changes a stored document of a company, in one unit of work. */
  changer,
  /** Reads and writes documents of one kind, each write with its events. */
  documents,
  /** Every item of a paged read. */
  everyPage,
  /** Refuses a command that a document's state does not allow. */
  expecting,
  /** An event with its payload. */
  happened,
  /** Fails when a condition holds. */
  refuseIf,
  /** The date it is in the company's time zone. */
  todayAt,
} from "./internal/service.js";
