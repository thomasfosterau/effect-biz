/**
 * A whole `Repository.Port` over one SQL table: the helper a domain
 * package's SQL repository layer is built with, on Postgres, SQLite and
 * Cloudflare D1.
 *
 * {@link make} takes the table, the entity (core's `Entity.make`), its column codecs (built from
 * `./Column` for the current dialect) and its allow-lists, and returns the
 * port:
 *
 * - **Reads** (`get`, `getMany`, `find`) read committed rows of the current
 *   tenant (`tenant_id` from `Tenancy.TenantContext`, always), each decoded
 *   through `Schema`. `find` translates core's `Query` into `WHERE` /
 *   `ORDER BY` over the `filterable` allow-list (a field off it is a
 *   `ValidationError`) and an extensible entity's `extensions`
 *   JSON column, and pages it by keyset with core's own cursors, so a cursor
 *   from the in-memory store continues here and the reverse.
 * - **Writes** (`insert`, `update`, `archive`, `restore`, and `execute` for
 *   the entity's own commands) are core's `Entity.repository`: effect-domain
 *   decides each against a fresh read, for a precise error (`AlreadyExists`,
 *   `NotFound`, `ConcurrencyConflict`, `InvalidTransition`), stamps the audit
 *   fields, and stages one version-guarded statement into the open
 *   `UnitOfWork.transaction`
 *   (`./SqlUnitOfWork`), or commit it at once outside one: an insert
 *   `ON CONFLICT DO NOTHING`, an update `WHERE tenant_id = ? AND id = ?
 *   AND version = ?`, each `RETURNING id` and guarded on one row.
 *
 * The table carries `id` (the primary key), `tenant_id`, one column per
 * field (snake_case by default), `version` and the audit columns
 * `created_at`, `created_by`, `updated_at`, `updated_by` and `archived_at`.
 * A database that cannot be reached is `Unavailable`; any other `SqlError`,
 * or a stored row that does not decode, is a defect.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Query from "@thomasfosterau/effect-biz/Query";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Aggregate from "@thomasfosterau/effect-domain/Aggregate";
import * as Transaction from "@thomasfosterau/effect-domain/Transaction";
import type * as Type from "@thomasfosterau/effect-domain/Type";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlConnection from "effect/sql/SqlConnection";
import type * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";
import * as String from "effect/String";
import * as Column from "./Column.js";
import * as Dialect from "./Dialect.js";
import * as Internal from "./internal/query.js";
import * as SqlFailure from "./internal/sqlFailure.js";
import * as SqlUnitOfWork from "./SqlUnitOfWork.js";

/**
 * How an allow-listed column compares and sorts: `text` (code-point order,
 * `COLLATE "C"` on Postgres), `id` (a UUID), `number`, `boolean`,
 * `timestamp` or `decimal` (`numeric` on Postgres; on SQLite and D1 the
 * canonical text compares as `REAL`, so a range or a sort on a decimal of
 * more than 15 significant digits is approximate there, while `eq` and `in`
 * stay exact).
 */
export type Kind = Internal.Kind;

/** A column codec with no services: the type of each of a repository's {@link Fields}. */
export type Codec = Internal.Codec;

/** The names of an entity's domain fields: not its id or audit fields, nor a class's nominal brand (a symbol). */
export type FieldNames<A> = {
  readonly [K in Exclude<keyof A, "id" | "audit">]-?: A[K] extends symbol ? never : K;
}[Exclude<keyof A, "id" | "audit">];

/** An entity's domain fields (every field but `id` and `audit`), each with its column codec. */
export type Fields<A> = {
  readonly [K in FieldNames<A>]: Codec & Schema.Schema<A[K]>;
};

/** How {@link make} maps an entity kind onto its table. */
export interface Options<
  A extends Audit.Audited,
  T extends Type.Any,
  Event extends Aggregate.Tagged,
> {
  /** The table, e.g. `"widgets"`. */
  readonly table: string;
  /** The entity (core's `Entity.make`), stored under its id. */
  readonly entity: Entity.Entity<A, A["id"], T, Event>;
  /** The domain fields' column codecs, for the current dialect's `./Column` codecs. */
  readonly fields: (columns: Column.Columns) => Fields<NoInfer<A>>;
  /** Column names that are not the field's name in snake_case. */
  readonly columns?: { readonly [K in keyof Fields<NoInfer<A>>]?: string };
  /**
   * The fields `find` may filter (`eq`, `in`, `range`) and sort by, with how
   * each compares; any other is a `ValidationError`. The id is always
   * allowed.
   */
  readonly filterable?: { readonly [K in Query.OptionalFieldsOf<NoInfer<A>, Query.Value>]?: Kind };
  /** The text fields `search` matches, case-insensitively. */
  readonly searchable?: ReadonlyArray<Query.FieldsOf<NoInfer<A>, string>>;
  /**
   * More statements to commit in the same batch as each write of an entity's
   * row, after it, given the entity as it will be stored: what keeps a table
   * derived from the entity in step with it. An effect when building them is
   * one, as encoding a row is.
   */
  readonly alongside?: (
    entity: A,
    tenantId: Tenancy.TenantId,
  ) =>
    | ReadonlyArray<Alongside>
    | Effect.Effect<ReadonlyArray<Alongside>, never, SqlClient.SqlClient>;
}

/** A statement committed with an entity's row (`Options.alongside`). */
export interface Alongside {
  /** The statement. */
  readonly statement: Statement.Statement<object>;
  /**
   * How many rows it must write and return, or the command is a
   * `ConcurrencyConflict`: an `INSERT … ON CONFLICT DO NOTHING RETURNING`
   * then holds a unique key. Any number when left out.
   */
  readonly rows?: number;
}

/** `find` with conditions of the caller's own, which {@link make} adds to a repository. */
export interface Conditional<A extends Audit.Audited> {
  /**
   * `find`, over the rows that also meet every condition: fragments over the
   * table's columns, for what a `Query` can't say. The tenant, the sort and
   * the cursors are `find`'s own.
   */
  readonly findWhere: (
    query: Query.Query<A>,
    request: Page.Request,
    conditions: ReadonlyArray<Statement.Fragment>,
  ) => Effect.Effect<
    Page.Page<A>,
    BizError.ValidationError | BizError.Unavailable,
    Tenancy.TenantContext
  >;
}

/**
 * What {@link make} and {@link indexes} both know of a repository's columns:
 * the name of each field's, and the allow-listed ones.
 */
const columnsOf = <A extends Audit.Audited, T extends Type.Any, Event extends Aggregate.Tagged>(
  options: Options<A, T, Event>,
  dialect: Dialect.Name,
) => {
  const fields: Readonly<Record<string, Codec>> = options.fields(Column.make(dialect));
  const overrides: Readonly<Partial<Record<string, string>>> = options.columns ?? {};
  const kinds: Readonly<Partial<Record<string, Kind>>> = options.filterable ?? {};
  const columnOf = (field: string): string =>
    Option.getOrElse(Option.flatMap(Record.get(overrides, field), Option.fromNullishOr), () =>
      String.camelToSnake(field),
    );
  const allowed = Array.filterMap(Record.toEntries(kinds), ([field, given]) =>
    Result.fromOption(
      Option.flatMap(Option.fromNullishOr(given), (kind) =>
        Option.map(Record.get(fields, field), (codec): readonly [string, Internal.Filterable] => [
          field,
          { column: columnOf(field), kind, codec, isOptional: Schema.is(codec)(Option.none()) },
        ]),
      ),
      () => undefined,
    ),
  );
  return { fields, columnOf, allowed };
};

/**
 * The `CREATE INDEX` statements `find` is served by, for a migration to run:
 * `(tenant_id, id)`, and `(tenant_id, <field>, id)` for each `filterable`
 * field, or only those in `fields`. Each field is indexed as `find` orders by
 * it (`CAST(… AS REAL)` for a decimal on SQLite and D1, `COLLATE "C"` for
 * text on Postgres): a database uses an index only for the expression it was
 * built on, so an index on the plain column would leave `find` sorting every
 * row of the tenant.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect";
 * import * as Audit from "@thomasfosterau/effect-biz/Audit";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Entity from "@thomasfosterau/effect-biz/Entity";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as SqlRepository from "@thomasfosterau/effect-biz-orm/sql/SqlRepository";
 * import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
 *
 * const Item = Schema.Struct({
 *   id: Id.make("ItemId"),
 *   price: Decimal.Decimal,
 *   audit: Audit.AuditFields,
 * });
 *
 * const program = Effect.gen(function* () {
 *   const statements = yield* SqlRepository.indexes({
 *     table: "items",
 *     entity: Entity.make("Item", Item),
 *     fields: (columns) => ({ price: columns.decimal }),
 *     filterable: { price: "decimal" },
 *   });
 *   return statements.map((statement) => statement.compile()[0]);
 * });
 *
 * Effect.runPromise(program.pipe(Effect.provide(Testing.layerSqlite))).then(console.log);
 * // [
 * //   'CREATE INDEX IF NOT EXISTS "items_tenant_idx" ON "items" (tenant_id, id)',
 * //   'CREATE INDEX IF NOT EXISTS "items_price_idx" ON "items" (tenant_id, CAST("price" AS REAL), id)',
 * // ]
 * ```
 */
export const indexes = <
  A extends Audit.Audited,
  T extends Type.Any,
  Event extends Aggregate.Tagged,
>(
  options: Options<A, T, Event>,
  fields?: ReadonlyArray<Query.FieldsOf<NoInfer<A>, Query.Value>>,
): Effect.Effect<
  ReadonlyArray<Statement.Statement<object>>,
  never,
  SqlClient.SqlClient | Dialect.Dialect
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const dialect = yield* Dialect.current;

    const { table } = options;
    // Postgres puts an index in its table's schema, and refuses one named there.
    const base = dialect.name === "postgres" ? table.slice(table.lastIndexOf(".") + 1) : table;
    const { allowed } = columnsOf(options, dialect.name);
    const wanted: ReadonlyArray<string> = fields ?? Array.map(allowed, ([field]) => field);
    return [
      sql`CREATE INDEX IF NOT EXISTS ${sql(`${base}_tenant_idx`)} ON ${sql(table)} (tenant_id, id)`,
      ...Array.map(
        Array.filter(allowed, ([field]) => Array.contains(wanted, field)),
        ([, filterable]) =>
          sql`CREATE INDEX IF NOT EXISTS ${sql(`${base}_${filterable.column}_idx`)} ON ${sql(table)} (tenant_id, ${Internal.ordered({ sql, dialect: dialect.name }, filterable)}, id)`,
      ),
    ];
  });

/** The audit columns of a row, on a dialect. */
const auditRow = (columns: Column.Columns) =>
  Schema.Struct({
    version: Audit.Version,
    created_at: columns.timestamp,
    created_by: Schema.NonEmptyString,
    updated_at: columns.timestamp,
    updated_by: Schema.NonEmptyString,
    archived_at: columns.nullable(columns.timestamp),
  });

/** The columns an update leaves as they are, or sets itself. */
const unchanged: ReadonlyArray<"id" | "tenant_id" | "version" | "created_at" | "created_by"> = [
  "id",
  "tenant_id",
  "version",
  "created_at",
  "created_by",
];

/**
 * A `Repository.Port` over one table of the current dialect, writing
 * through the {@link SqlUnitOfWork.Committer} of `./SqlUnitOfWork`'s layer
 * (inside a `UnitOfWork.transaction` its writes join the batch; outside one,
 * each commits at once). An insert that breaks a unique key of the table is a
 * `ConcurrencyConflict`, so the command runs again: read the key first, and
 * fail with `AlreadyExists` when it is taken.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Schema } from "effect";
 * import { SqlClient } from "effect/sql";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as Audit from "@thomasfosterau/effect-biz/Audit";
 * import * as Entity from "@thomasfosterau/effect-biz/Entity";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as SqlRepository from "@thomasfosterau/effect-biz-orm/sql/SqlRepository";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
 *
 * const NoteId = Id.make("NoteId");
 *
 * const Note = Schema.Struct({ id: NoteId, text: Schema.String, audit: Audit.AuditFields });
 *
 * const NoteEntity = Entity.make("Note", Note);
 *
 * const program = Effect.gen(function* () {
 *   const sql = yield* SqlClient.SqlClient;
 *   yield* sql`CREATE TABLE notes (
 *     id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, text TEXT NOT NULL,
 *     version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL,
 *     updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, archived_at TEXT
 *   )`;
 *   const notes = yield* SqlRepository.make({
 *     table: "notes",
 *     entity: NoteEntity,
 *     fields: () => ({ text: Schema.String }),
 *     filterable: { text: "text" },
 *     searchable: ["text"],
 *   });
 *   const audit = yield* Audit.created;
 *   yield* notes.insert({ id: yield* Id.generate(NoteId), text: "Call back", audit });
 *   yield* notes.insert({ id: yield* Id.generate(NoteId), text: "Book flights", audit });
 *   const page = yield* notes.find({ search: "CALL", sort: [{ field: "text" }] });
 *   return page.items.map((note) => note.text);
 * });
 *
 * const layer = SqlUnitOfWork.layer().pipe(
 *   Layer.provideMerge(Layer.merge(Testing.layerSqlite, Id.layer)),
 * );
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(tenant),
 *     Actor.withActor(Actor.system("example")),
 *   ),
 * ).then(console.log); // ["Call back"]
 * ```
 */
export const make = <A extends Audit.Audited, T extends Type.Any, Event extends Aggregate.Tagged>(
  options: Options<A, T, Event>,
): Effect.Effect<
  Repository.Port<A, A["id"]> & Entity.Repository<A, A["id"], T, Event> & Conditional<A>,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const dialect = yield* Dialect.current;
    const committer = yield* SqlUnitOfWork.Committer;
    const { entity, table, alongside = () => [] } = options;
    const columns = Column.make(dialect.name);
    const { fields, columnOf, allowed } = columnsOf(options, dialect.name);
    const Domain = Schema.Struct(fields);
    const Key = Schema.Struct({ id: entity.key });
    const AuditRow = auditRow(columns);
    const fieldOf: Readonly<Record<string, string>> = Record.fromEntries(
      Array.map(Record.keys(fields), (field) => [columnOf(field), field] as const),
    );
    const isKey = Schema.is(entity.key);
    const spec: Internal.Spec = {
      sql,
      dialect: dialect.name,
      table,
      filterable: HashMap.fromIterable(
        Array.append(allowed, [
          "id",
          { column: "id", kind: "id", codec: entity.key, isOptional: false },
        ] as const),
      ),
      searchable: HashMap.fromIterable(
        Array.map(options.searchable ?? [], (field) => [field, columnOf(field)] as const),
      ),
      extensions: Option.map(Record.get(fields, "extensions"), () => columnOf("extensions")),
    };

    /** A stored row as the entity: every column decoded through its codec. */
    const decode = (raw: SqlConnection.Row): Effect.Effect<A> =>
      Effect.map(
        Effect.all(
          [
            Schema.decodeEffect(Domain)(
              Record.mapKeys(raw, (column) =>
                Option.getOrElse(Record.get(fieldOf, column), () => column),
              ),
            ),
            Schema.decodeUnknownEffect(Key)(raw),
            Schema.decodeUnknownEffect(AuditRow)(raw),
          ],
          { concurrency: 1 },
        ),
        ([domain, key, stored]) =>
          entity.make({
            ...domain,
            id: key.id,
            audit: new Audit.AuditFields({
              createdAt: stored.created_at,
              createdBy: stored.created_by,
              updatedAt: stored.updated_at,
              updatedBy: stored.updated_by,
              version: stored.version,
              archivedAt: stored.archived_at,
            }),
          }),
      ).pipe(Effect.orDie);

    /** The entity as the tenant's row: every column encoded through its codec. */
    const encode = (value: A, tenantId: Tenancy.TenantId): Effect.Effect<SqlConnection.Row> =>
      Effect.map(
        Effect.all(
          [
            // A struct of no fields would pass the entity through whole.
            Schema.encodeUnknownEffect(Domain)(Record.isEmptyReadonlyRecord(fields) ? {} : value),
            Schema.encodeEffect(Key)({ id: value.id }),
            Schema.encodeEffect(AuditRow)({
              version: value.audit.version,
              created_at: value.audit.createdAt,
              created_by: value.audit.createdBy,
              updated_at: value.audit.updatedAt,
              updated_by: value.audit.updatedBy,
              archived_at: value.audit.archivedAt,
            }),
          ],
          { concurrency: 1 },
        ),
        ([domain, key, stored]) => ({
          ...key,
          tenant_id: tenantId,
          ...Record.mapKeys(domain, columnOf),
          ...stored,
        }),
      ).pipe(Effect.orDie);

    const rowsOf = (
      statement: Effect.Effect<ReadonlyArray<SqlConnection.Row>, SqlError.SqlError>,
    ): Effect.Effect<ReadonlyArray<A>, BizError.Unavailable> =>
      Effect.flatMap(Effect.catchTag(statement, "SqlError", SqlFailure.raise), (rows) =>
        Effect.forEach(rows, decode, { concurrency: 1 }),
      );

    /** The tenant's stored entity with this id, if any. */
    const load = (
      tenantId: Tenancy.TenantId,
      id: A["id"],
    ): Effect.Effect<Option.Option<A>, BizError.Unavailable> =>
      isKey(id)
        ? Effect.map(
            rowsOf(sql`SELECT * FROM ${sql(table)} WHERE tenant_id = ${tenantId} AND id = ${id}`),
            Array.head,
          )
        : Effect.succeedNone;

    const Versions = Schema.Array(Schema.Struct({ version: Audit.Version }));

    /** The conflict of a write from `expected`, with the version the store holds now (0 for none). */
    const conflict = (
      tenantId: Tenancy.TenantId,
      id: A["id"],
      expected: number,
    ): Effect.Effect<BizError.ConcurrencyConflict, BizError.Unavailable> =>
      sql`SELECT version FROM ${sql(table)} WHERE tenant_id = ${tenantId} AND id = ${id}`.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Versions)),
        Effect.map(
          (rows) =>
            new BizError.ConcurrencyConflict({
              entity: entity.name,
              id,
              expected,
              actual: Option.match(Array.head(rows), {
                onNone: () => 0,
                onSome: (row) => row.version,
              }),
            }),
        ),
        Effect.catchTags({ SqlError: SqlFailure.raise, SchemaError: Effect.die }),
      );

    const writes = Entity.repository(entity, {
      load,
      stage: (tenantId, { key, expected, row }) =>
        Effect.flatMap(encode(row, tenantId), (encoded) => {
          const guard = conflict(tenantId, key, expected);
          const write = SqlUnitOfWork.guarded(
            expected === 0
              ? sql`INSERT INTO ${sql(table)} ${sql.insert(encoded)} ON CONFLICT DO NOTHING RETURNING id`
              : sql`UPDATE ${sql(table)} SET ${sql.update(encoded, unchanged)}, version = version + 1 WHERE tenant_id = ${tenantId} AND id = ${key} AND version = ${expected} RETURNING id`,
            { conflict: guard },
          );
          const others = alongside(row, tenantId);
          const built = Effect.isEffect(others)
            ? Effect.provideService(others, SqlClient.SqlClient, sql)
            : Effect.succeed(others);
          return Effect.flatMap(built, (more) =>
            Effect.forEach(
              [
                write,
                ...Array.map(more, ({ statement, rows }) =>
                  rows === undefined
                    ? SqlUnitOfWork.unguarded(statement)
                    : SqlUnitOfWork.guarded(statement, { rows, conflict: guard }),
                ),
              ],
              (each) => Transaction.stage(SqlUnitOfWork.journal, each),
              { concurrency: 1, discard: true },
            ),
          );
        }),
      transaction: UnitOfWork.once(SqlUnitOfWork.journal, committer.commit),
    });

    const note = (rows: ReadonlyArray<A>) =>
      UnitOfWork.noteReads(
        entity.name,
        Array.map(rows, ({ id, audit }) => ({ id, version: audit.version })),
      );

    const findWhere: Conditional<A>["findWhere"] = (query, request, conditions) =>
      Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
        Effect.flatMap(
          Internal.select(spec, tenantId, query, request, conditions),
          ({ statement, limit }) =>
            rowsOf(statement).pipe(
              Effect.map((rows) => Query.pageOf(query, limit, rows)),
              Effect.tap(({ items }) => note(items)),
            ),
        ),
      );

    return {
      ...writes,
      get: (id) =>
        Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
          Effect.flatMap(load(tenantId, id), (stored) =>
            Effect.fromOption(stored, () => new BizError.NotFound({ entity: entity.name, id })),
          ).pipe(Effect.tap((row) => note([row]))),
        ),
      getMany: (ids) =>
        Effect.flatMap(Tenancy.currentTenant, (tenantId) => {
          const wanted = Array.filter(Array.dedupe(Array.fromIterable(ids)), isKey);
          return Array.isReadonlyArrayNonEmpty(wanted)
            ? Effect.map(
                rowsOf(
                  sql`SELECT * FROM ${sql(table)} WHERE tenant_id = ${tenantId} AND ${Internal.anyOf(spec, sql`id`, wanted)}`,
                ),
                (found) => {
                  const byId = HashMap.fromIterable(
                    Array.map(found, (stored) => [stored.id, stored] as const),
                  );
                  return Array.getSomes(Array.map(wanted, (id) => HashMap.get(byId, id)));
                },
              ).pipe(Effect.tap(note))
            : Effect.succeed([]);
        }),
      find: (query, request = {}) => findWhere(query, request, []),
      findWhere,
    };
  });
