/**
 * Declares a module's tables with effect-orm, for the current dialect and
 * under the names the host chose (`./sql/Tables`).
 *
 * One declaration is what the migrations create (`./Migrations`), what a
 * repository reads and writes (`./Repository`) and what a query of the
 * module's own is typed by.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as Repository from "./sql/SqlRepository.js";
import * as Dialect from "./sql/Dialect.js";
import * as CoreTables from "./sql/Tables.js";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { snakeCase } from "@thomasfosterau/effect-orm/Column";
import type { AnyColumnBuilder } from "@thomasfosterau/effect-orm/Column";
import type { Constraint } from "@thomasfosterau/effect-orm/Constraint";
import type { Declarable } from "@thomasfosterau/effect-orm/Database";
import { type Expr, sql } from "@thomasfosterau/effect-orm/Expr";
import * as Table from "@thomasfosterau/effect-orm/Table";
import * as Index from "@thomasfosterau/effect-orm/TableIndex";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Columns from "./Columns.js";

/** Column builders by field. */
export type Builders = Readonly<Record<string, AnyColumnBuilder>>;

/** A table by its own name, without the host's prefix, and the columns it is declared with. */
export type TableOf<N extends string, B extends Builders> = Table.Table<
  `${string}${N}`,
  Table.BindColumns<`${string}${N}`, B>
>;

/** The columns {@link Declare}'s `entity` adds before the entity's own. */
const keyColumns = <A extends string>(columns: Columns.Columns, id: Schema.Codec<A, string>) => ({
  id: columns.id(id).primaryKey(),
  tenantId: columns.id(Tenancy.TenantId),
});

/** The columns {@link Declare}'s `entity` adds after the entity's own: its audit fields. */
const auditColumns = (columns: Columns.Columns) => ({
  version: columns.integer(Audit.Version),
  createdAt: columns.timestamp(),
  createdBy: columns.text(Schema.NonEmptyString),
  updatedAt: columns.timestamp(),
  updatedBy: columns.text(Schema.NonEmptyString),
  archivedAt: columns.timestamp().nullable(),
});

/** The columns of an entity's table: its key, its own, and its audit fields. */
export type EntityColumns<A extends string, B extends Builders> = ReturnType<typeof keyColumns<A>> &
  B &
  ReturnType<typeof auditColumns>;

/** The fields of an entity's table that are no field of the entity's own. */
export const reserved: ReadonlyArray<string> = [
  "id",
  "tenantId",
  "version",
  "createdAt",
  "createdBy",
  "updatedAt",
  "updatedBy",
  "archivedAt",
];

/** What a table is declared with: the {@link Columns.Columns} of the dialect, and these. */
export interface Declare extends Columns.Columns {
  /**
   * A table. A column is named by its field in snake_case unless the builder
   * is `.named(...)`.
   */
  readonly table: <const N extends string, const B extends Builders>(
    name: N,
    columns: B,
    constraints?: (table: TableOf<N, B>) => ReadonlyArray<Constraint<`${string}${N}`>>,
  ) => TableOf<N, B>;
  /**
   * The table of an entity, for `Repository.make`: `id`, `tenant_id`, a
   * column for each of its fields, and the audit columns. Give `id` a column
   * among them when it is no UUID.
   */
  readonly entity: <const N extends string, A extends string, const B extends Builders>(
    name: N,
    id: Schema.Codec<A, string>,
    columns: B,
    constraints?: (
      table: TableOf<N, EntityColumns<A, B>>,
    ) => ReadonlyArray<Constraint<`${string}${N}`>>,
  ) => TableOf<N, EntityColumns<A, B>>;
  /** An index of a table, named for the table and `suffix`: `effect_biz_accounts_code_key`. */
  readonly index: <T extends Table.AnyTable>(
    table: T,
    suffix: string,
    on: Parameters<typeof Index.make<string, T>>[2],
    options?: Index.IndexOptions<Table.Scope<T>>,
  ) => Index.Index;
  /**
   * The indexes `find` is served by: of the tenant's rows by id, and by each
   * field in `kinds`, as `find` orders by it. Leave out of `kinds` a field
   * that needs none.
   */
  readonly findIndexes: <T extends EntityTable>(
    table: T,
    kinds: { readonly [K in Exclude<keyof Table.Columns<T>, "id">]?: Repository.Kind },
  ) => ReadonlyArray<Index.Index>;
  /**
   * The key of an index by a time or a number that a row may have none of, as
   * `find` orders by it: the rows without one come first, as SQLite has them.
   */
  readonly optionalKey: <N extends string>(column: Expr<unknown, N>) => Index.Key<N>;
  /**
   * The index a condition on an extension's field is served by, over the
   * column of an extensible entity's extensions. Only Postgres has one.
   */
  readonly extensionIndexes: <T extends Table.AnyTable, A>(
    table: T,
    extensions: Expr<A, Table.Name<T>>,
  ) => ReadonlyArray<Index.Index>;
}

/** Any table {@link Declare}'s `entity` made. */
export type EntityTable = Table.AnyTable & {
  readonly [Table.TableTypeId]: {
    readonly columns: { readonly id: Table.AnyColumn; readonly tenantId: Table.AnyColumn };
  };
};

/** The builders with each column named, in snake_case where it has no name. */
const named = <B extends Builders>(builders: B): B =>
  // SAFETY: naming a builder changes nothing its type tells.
  Record.map(builders, (builder, field) =>
    builder.config.name === undefined ? builder.named(snakeCase(field)) : builder,
  ) as B;

/** A column as `find` orders by it, which an index must repeat to be used. */
const ordered = (dialect: Dialect.Info, column: Table.AnyColumn, kind: Repository.Kind) => {
  if (dialect.name === "postgres") {
    return kind === "text" ? Index.key(column).collate("C") : Index.key(column);
  }
  return Index.key(kind === "decimal" ? sql`CAST(${column} AS REAL)` : column);
};

const index: Declare["index"] = (on, suffix, keys, options) =>
  Index.make(`${Table.getName(on)}_${suffix}`, on, keys, options);

const declareWith = (dialect: Dialect.Info, naming: CoreTables.Naming): Declare => {
  const columns = Columns.make(dialect.name);
  const table: Declare["table"] = (name, builders, constraints) => {
    const full = `${naming.prefix}${name}` as const;
    return Option.match(naming.schema, {
      onNone: () => Table.make(full, named(builders), constraints),
      onSome: (schema) => Table.makeIn(schema)(full, named(builders), constraints),
    });
  };
  return {
    ...columns,
    table,
    entity: (name, id, builders, constraints) =>
      table(
        name,
        { ...keyColumns(columns, id), ...builders, ...auditColumns(columns) },
        constraints,
      ),
    index,
    findIndexes: (on, kinds) => {
      const {
        id,
        tenantId,
        ...others
      }: Readonly<Record<string, Table.AnyColumn>> & {
        readonly id: Table.AnyColumn;
        readonly tenantId: Table.AnyColumn;
      } = Table.getColumns(on);
      const wanted: Readonly<Partial<Record<string, Repository.Kind>>> = kinds;
      return [
        index(on, "tenant_idx", [tenantId, id]),
        ...Array.flatMap(Record.toEntries(others), ([field, column]) =>
          Array.map(Array.fromNullishOr(wanted[field]), (kind) =>
            index(on, `${column.name}_idx`, [tenantId, ordered(dialect, column, kind), id]),
          ),
        ),
      ];
    },
    optionalKey: (column) =>
      dialect.name === "postgres" ? Index.key(column).nullsFirst() : Index.key(column),
    extensionIndexes: (on, extensions) =>
      dialect.name === "postgres"
        ? [
            index(on, "extensions_idx", [Index.key(extensions).op("jsonb_path_ops")], {
              using: "gin",
            }),
          ]
        : [],
  };
};

/**
 * A module's tables and indexes, declared for the dialect and the names in
 * the context.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
 * import * as Table from "@thomasfosterau/effect-orm/Table";
 * import * as Tables from "@thomasfosterau/effect-biz-orm/Tables";
 *
 * const tables = Tables.make((declare) => {
 *   const notes = declare.entity("notes", Id.make("NoteId"), {
 *     body: declare.text(Schema.String),
 *     dueAt: declare.timestamp().nullable(),
 *   });
 *   return { notes, indexes: declare.findIndexes(notes, { dueAt: "timestamp" }) };
 * });
 *
 * const program = Effect.map(tables, ({ notes }) => [Table.getName(notes), notes.dueAt.name]);
 * Effect.runPromise(program.pipe(Effect.provide(Testing.layerSqlite))).then(console.log);
 * // ["effect_biz_notes", "due_at"]
 * ```
 */
export const make = <A>(
  declare: (tables: Declare) => A,
): Effect.Effect<A, never, Dialect.Dialect> =>
  Effect.gen(function* () {
    return declare(declareWith(yield* Dialect.current, yield* CoreTables.Current));
  });

/** What a migration creates: a table, an index or another object of the database. */
export type Declared = Declarable;
