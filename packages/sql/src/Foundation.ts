/**
 * The tables of core's own entities: companies, number sequences and the
 * event outbox and inbox.
 *
 * See {@link module} for an example.
 *
 * @module
 */

import type * as Migrator from "./Migrator.js";
import * as SqlCompanies from "./SqlCompanies.js";
import * as SqlNumberSequences from "./SqlNumberSequences.js";
import * as SqlOutbox from "./SqlOutbox.js";

/**
 * The migrations of `./SqlCompanies`, `./SqlNumberSequences` and
 * `./SqlOutbox`, as the module `"core"`, which every domain package's module
 * depends on.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Foundation from "@thomasfosterau/effect-biz-sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-sql/Migrator";
 * import * as Testing from "@thomasfosterau/effect-biz-sql/Testing";
 *
 * const planned = Migrator.plan([Foundation.module]);
 *
 * Effect.runPromise(planned.pipe(Effect.provide(Testing.layerSqlite))).then((steps) =>
 *   console.log(steps.map((step) => step.id)),
 * );
 * // ["0001_create_companies", "0002_create_number_sequences", "0003_create_events"]
 * ```
 */
export const module: Migrator.Module = {
  name: "core",
  dependsOn: [],
  migrations: [SqlCompanies.migration, SqlNumberSequences.migration, SqlOutbox.migration],
};
