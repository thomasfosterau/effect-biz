/**
 * The tables of core's own entities: companies, number sequences, the
 * event outbox and inbox, the audit trail, notes and attachments.
 *
 * See {@link module} for an example.
 *
 * @module
 */

import type * as Migrator from "./Migrator.js";
import * as SqlAttachments from "./SqlAttachments.js";
import * as SqlAuditTrail from "./SqlAuditTrail.js";
import * as SqlCompanies from "./SqlCompanies.js";
import * as SqlNotes from "./SqlNotes.js";
import * as SqlNumberSequences from "./SqlNumberSequences.js";
import * as SqlOutbox from "./SqlOutbox.js";

/**
 * The migrations of `./SqlCompanies`, `./SqlNumberSequences`, `./SqlOutbox`,
 * `./SqlAuditTrail`, `./SqlNotes` and `./SqlAttachments`, as the module `"core"`, which every domain module's module
 * depends on.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 * import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
 *
 * const planned = Migrator.plan([Foundation.module]);
 *
 * Effect.runPromise(planned.pipe(Effect.provide(Testing.layerSqlite))).then((steps) =>
 *   console.log(steps.map((step) => step.id)),
 * );
 * // ["0001_create_companies", "0002_create_number_sequences", "0003_create_events",
 * //  "0004_create_audit_entries", "0005_create_notes", "0006_create_attachments"]
 * ```
 */
export const module: Migrator.Module = {
  name: "core",
  dependsOn: [],
  migrations: [
    SqlCompanies.migration,
    SqlNumberSequences.migration,
    SqlOutbox.migration,
    SqlAuditTrail.migration,
    SqlNotes.migration,
    SqlAttachments.migration,
  ],
  // The relay claims every tenant's events from one queue, and `purge` clears them.
  acrossTenants: ["outbox", "inbox"],
};
