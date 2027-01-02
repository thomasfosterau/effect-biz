/**
 * Core's `Notes.NoteRepository` over SQL, in the `notes` table.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Notes from "@thomasfosterau/effect-biz/Notes";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Column from "./Column.js";
import type * as Dialect from "./Dialect.js";
import * as Records from "./internal/records.js";
import type * as Migrator from "./Migrator.js";
import * as SqlRepository from "./SqlRepository.js";
import type * as SqlUnitOfWork from "./SqlUnitOfWork.js";
import * as Tables from "./Tables.js";

const TABLE = "notes";

/** How the notes are stored in the table called `table`. */
const optionsFor = (table: string) =>
  ({
    table,
    entity: Notes.entity,
    fields: (columns: Column.Columns) => ({
      ...Records.fields(columns),
      format: Notes.Format,
      body: columns.nullable(Notes.Body),
    }),
    filterable: Records.filterable,
  }) as const;

/** Creates the table of notes: one of `Foundation.module`'s migrations. */
export const migration: Migrator.Migration = {
  id: "0005_create_notes",
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* Records.createTable(
      yield* Tables.name(TABLE),
      sql`format text NOT NULL, body text`,
    );
  }),
};

/**
 * The `Notes.NoteRepository` over the `notes` table that
 * `Foundation.module`'s migrations create.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Notes from "@thomasfosterau/effect-biz/Notes";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 * import * as SqlNotes from "@thomasfosterau/effect-biz-orm/sql/SqlNotes";
 * import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
 *
 * const order = { entityKind: "Order", entityId: "SO-1" };
 *
 * const program = Effect.gen(function* () {
 *   yield* Migrator.run([Foundation.module]);
 *   const notes = yield* Notes.Notes;
 *   yield* notes.add({ entity: order, body: "Leave it at the side gate" });
 *   const { items } = yield* notes.list(order);
 *   return items.map(({ audit }) => audit.createdBy);
 * });
 *
 * const layer = Notes.layer.pipe(
 *   Layer.provide([SqlNotes.layer, EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer()))]),
 *   Layer.provide(Id.layer),
 *   Layer.provideMerge(SqlUnitOfWork.layer()),
 *   Layer.provideMerge(Testing.layerSqlite),
 * );
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Actor.withActor(Actor.system("example")),
 *   ),
 * ).then(console.log); // ["example"]
 * ```
 */
export const layer: Layer.Layer<
  Notes.NoteRepository,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> = Layer.effect(
  Notes.NoteRepository,
  Effect.map(
    Effect.flatMap(Tables.name(TABLE), (table) => SqlRepository.make(optionsFor(table))),
    Notes.NoteRepository.of,
  ),
);
