/**
 * The events of an import, each at version 1. A payload carries the
 * importer, how far it has come and the counts, never what the file says.
 *
 * See {@link Started} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as ImportJob from "./ImportJob.js";

const { importer, status, rows, done, counts } = ImportJob.ImportJob.fields;

/** What every event of an import carries. */
export const Payload = Schema.Struct({
  /** The import. */
  importJobId: ImportJob.ImportJobId,
  /** What reads and saves its rows. */
  importer,
  /** Where it stands. */
  status,
  /** How many rows the file has. */
  rows,
  /** How many of them the pass under way has done. */
  done,
  /** What came of those. */
  counts,
});

/** What every event of an import carries. */
export type Payload = typeof Payload.Type;

/** The payload of an import's events. */
export const payloadOf = (
  job: Omit<Payload, "importJobId"> & Pick<ImportJob.ImportJob, "id">,
): Payload => ({
  importJobId: job.id,
  importer: job.importer,
  status: job.status,
  rows: job.rows,
  done: job.done,
  counts: job.counts,
});

/**
 * An import was started: its file is stored, and nothing of it was checked.
 *
 * @example
 * ```ts
 * import * as ImportJobEvent from "@thomasfosterau/effect-biz/imports/ImportJobEvent";
 *
 * console.log(ImportJobEvent.Started.type, ImportJobEvent.Started.version); // "imports.job.started" 1
 * ```
 */
export const Started = DomainEvent.make("imports.job.started", Payload);

/** Some more rows were checked or saved, and there are others to go. */
export const Progressed = DomainEvent.make("imports.job.progressed", Payload);

/** Every row was checked. */
export const Checked = DomainEvent.make("imports.job.checked", Payload);

/** Every row was gone through to be saved. */
export const Completed = DomainEvent.make("imports.job.completed", Payload);

/** The import was given up. What was saved by then is kept. */
export const Cancelled = DomainEvent.make("imports.job.cancelled", Payload);

/** Every event of an import but its progress, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Started,
  Checked,
  Completed,
  Cancelled,
]);
