/**
 * A whole `Repository.Port` over a table that `./Tables` declares: core's
 * `sql/SqlRepository`, which reads its columns and codecs from the
 * declaration.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import type * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as Entity from "@thomasfosterau/effect-biz/Entity";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import * as SqlRepository from "@thomasfosterau/effect-biz/sql/SqlRepository";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import type * as Aggregate from "@thomasfosterau/effect-domain/Aggregate";
import type * as Type from "@thomasfosterau/effect-domain/Type";
import type { Expr } from "@thomasfosterau/effect-orm/Expr";
import * as Table from "@thomasfosterau/effect-orm/Table";
import * as Array from "effect/Array";
import type * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Tables from "./Tables.js";

/** A table with a column of the right type for each of an entity's fields. */
export type TableFor<A extends Audit.Audited> = Tables.EntityTable & {
  readonly [K in SqlRepository.FieldNames<A>]: Expr<A[K], string>;
};

/** How {@link make} maps an entity onto its table. */
export interface Options<
  A extends Audit.Audited,
  T extends Type.Any,
  Event extends Aggregate.Tagged,
> extends Pick<SqlRepository.Options<A, T, Event>, "filterable" | "searchable" | "alongside"> {
  /** The table, which `Tables.make`'s `entity` declared. */
  readonly table: TableFor<NoInfer<A>>;
  /** The entity it holds (core's `Entity.make`): a row class of its own, where that differs from the domain's. */
  readonly entity: Entity.Entity<A, A["id"], T, Event>;
}

/**
 * A repository over a declared table, with all that core's
 * `SqlRepository.make` gives one: every read is of the current tenant, every
 * write is guarded by the version it was decided on and joins the open
 * `UnitOfWork.transaction`, and `find` pages by core's cursors. A unique
 * index refuses a second row, as `ConcurrencyConflict`.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Schema } from "effect";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as Audit from "@thomasfosterau/effect-biz/Audit";
 * import * as Entity from "@thomasfosterau/effect-biz/Entity";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Migrations from "@thomasfosterau/effect-biz-orm/Migrations";
 * import * as Repository from "@thomasfosterau/effect-biz-orm/Repository";
 * import * as Tables from "@thomasfosterau/effect-biz-orm/Tables";
 *
 * const NoteId = Id.make("NoteId");
 * const Note = Schema.Struct({ id: NoteId, body: Schema.String, audit: Audit.AuditFields });
 *
 * const tables = Tables.make((declare) => {
 *   const notes = declare.entity("notes", NoteId, { body: declare.text(Schema.String) });
 *   return { notes, indexes: declare.findIndexes(notes, { body: "text" }) };
 * });
 *
 * const module = Migrations.make({
 *   name: "notes",
 *   dependsOn: [],
 *   versions: [
 *     {
 *       id: "0001_create_notes",
 *       declared: Effect.map(tables, ({ notes, indexes }) => [notes, ...indexes]),
 *     },
 *   ],
 * });
 *
 * const program = Effect.gen(function* () {
 *   yield* Migrator.run([module]);
 *   const notes = yield* Repository.make({
 *     table: (yield* tables).notes,
 *     entity: Entity.make("Note", Note),
 *     filterable: { body: "text" },
 *   });
 *   const audit = yield* Audit.created;
 *   yield* notes.insert({ id: yield* Id.generate(NoteId), body: "Call back", audit });
 *   const page = yield* notes.find({ eq: { body: "Call back" } });
 *   return page.items.length;
 * });
 *
 * const layer = SqlUnitOfWork.layer().pipe(
 *   Layer.provideMerge(Layer.merge(Testing.layerSqlite, Id.layer)),
 * );
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Actor.withActor(Actor.system("example")),
 *   ),
 * ).then(console.log); // 1
 * ```
 */
export const make = <A extends Audit.Audited, T extends Type.Any, Event extends Aggregate.Tagged>({
  table,
  ...options
}: Options<A, T, Event>): Effect.Effect<
  Repository.Port<A, A["id"]> &
    Entity.Repository<A, A["id"], T, Event> &
    SqlRepository.Conditional<A>,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> => {
  const columns = Record.filter(
    Table.getColumns(table),
    (_, field) => !Array.contains(Tables.reserved, field),
  );
  return SqlRepository.make({
    ...options,
    table: Table.qualifiedName(table),
    // SAFETY: `TableFor` requires a column of each field's type, and a column's schema is the
    // codec it was declared with.
    fields: () => Record.map(columns, ({ schema }) => schema) as SqlRepository.Fields<A>,
    // SAFETY: the same columns, by the same fields.
    columns: Record.map(columns, ({ name }) => name) as {
      readonly [K in keyof SqlRepository.Fields<A>]?: string;
    },
  });
};
