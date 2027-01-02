/**
 * Row-level security on Postgres, for a host that turns it on: the database
 * itself refuses a statement the rows of any tenant but the caller's. It is a
 * second safeguard, beside the tenant condition that every query has.
 *
 * A host turns it on in two places:
 *
 * - {@link migrations} adds the policies to every table that has a
 *   `tenant_id`, those of later migrations included.
 * - {@link layer} is the client its repositories then run on. It tells
 *   Postgres the caller's tenant (`Tenancy.TenantContext`) with each
 *   statement, for that statement's transaction only, and is refused when the
 *   policies do not hold its role.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Dialect from "./Dialect.js";
import * as SqlFailure from "./internal/sqlFailure.js";
import * as TenantClient from "./internal/tenantClient.js";
import type * as Migrator from "./Migrator.js";
import * as Tables from "./Tables.js";

/** Raised while {@link layer} is built on a database that has no row-level security. */
export class PostgresRequired extends Schema.TaggedError<
  PostgresRequired,
  { readonly brand: unique symbol }
>()("PostgresRequired", {
  /** The dialect of the database. */
  dialect: Dialect.Name,
}) {
  /** A message built from the dialect. */
  override get message(): string {
    return `Row-level security needs Postgres, and the database is ${this.dialect}`;
  }
}

/** Raised while {@link layer} is built when a table's policies would not hold its role to one tenant. */
export class NotEnforced extends Schema.TaggedError<
  NotEnforced,
  { readonly brand: unique symbol }
>()("NotEnforced", {
  /** The role the client connects as. */
  role: Schema.String,
  /** The tables that are missing, have no policies, or whose policies the role skips. */
  tables: Schema.Array(Schema.String),
}) {
  /** A message naming the role and the tables, and what to do. */
  override get message(): string {
    return `Row-level security does not hold the role "${this.role}" to one tenant in ${this.tables.join(", ")}: run RowSecurity.migrations first, and connect as a role that does not own the tables, is no superuser and has no BYPASSRLS`;
  }
}

/** The table a statement creates or drops, quoted as the statement has it. */
const created = /^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:"[^"]+"\.)?"[^"]+")\s*\(/i;
const dropped = /^\s*DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?((?:"[^"]+"\.)?"[^"]+")/i;

/** A column's definition: its name at the start of a line, or after a comma or a parenthesis. */
const tenantColumn = /[(,]\s*"?tenant_id"?\s/i;

const nameIn = (pattern: RegExp, statement: string): Option.Option<string> =>
  Option.flatMap(Option.fromNullishOr(pattern.exec(statement)), (match) =>
    Option.fromUndefinedOr(match[1]),
  );

/** The SQL of a migration. */
const textsOf = (migration: Migrator.Migration) =>
  Effect.map(
    migration.statements,
    Array.map((statement) => statement.compile(true)[0]),
  );

/** The tables that statements create with a `tenant_id`. One that can't be read is a defect, never skipped. */
const tenantTables = (statements: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<string>> =>
  Effect.map(
    Effect.forEach(
      Array.filter(statements, (statement) => /^\s*CREATE\s+(?:\w+\s+)?TABLE\b/i.test(statement)),
      (statement) =>
        Option.match(nameIn(created, statement), {
          onNone: () =>
            Effect.die(`Row-level security can't tell which table this is: ${statement}`),
          onSome: (table) =>
            Effect.succeed(tenantColumn.test(statement) ? Option.some(table) : Option.none()),
        }),
      { concurrency: 1 },
    ),
    Array.getSomes,
  );

/** A table's policies: its rows are their tenant's, and where `isAcross`, anyone's who asks for all. */
const policiesOf = Effect.fnUntraced(function* (table: string, isAcross: boolean) {
  const sql = yield* SqlClient.SqlClient;
  const statements = [
    `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`,
    // A setting that was made for a transaction is empty after it, not absent.
    `CREATE POLICY effect_biz_tenant ON ${table} USING (tenant_id = CAST(NULLIF(current_setting('${TenantClient.tenantSetting}', true), '') AS uuid))`,
    ...(isAcross
      ? [
          `CREATE POLICY effect_biz_across_tenants ON ${table} USING (current_setting('${TenantClient.acrossSetting}', true) = 'on')`,
        ]
      : []),
  ];

  return Array.map(statements, (statement) => sql.unsafe<object>(statement));
});

/** The migration that adds policies to the tables another creates. */
const securing = (module: Migrator.Module, migration: Migrator.Migration): Migrator.Migration => ({
  id: migration.id,
  statements: Effect.gen(function* () {
    if ((yield* Dialect.current).name !== "postgres") {
      return [];
    }
    const sql = yield* SqlClient.SqlClient;
    const across = Array.map(
      yield* Effect.forEach(module.acrossTenants ?? [], Tables.name, { concurrency: 1 }),
      (name) => sql`${sql(name)}`.compile(true)[0],
    );
    const tables = yield* tenantTables(yield* textsOf(migration));

    return Array.flatten(
      yield* Effect.forEach(tables, (table) => policiesOf(table, Array.contains(across, table)), {
        concurrency: 1,
      }),
    );
  }),
});

/**
 * `modules`, each with one after it, `<name>.row-security`, that adds the
 * policies to its tables: give `Migrator.run` the result instead. A database
 * that was migrated without them gets those it lacks. Once added, they stay,
 * so go on giving it the result: a client that sets no tenant reads no rows
 * and writes none, unless its role skips the policies.
 *
 * A table without a `tenant_id` is of no tenant and gets none:
 * `Migrator`'s record, the outbox's deliveries, and the workflow engine's own
 * tables, which are not effect-biz's. On SQLite and D1 nothing is added.
 *
 * @example
 * ```ts
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as RowSecurity from "@thomasfosterau/effect-biz-orm/sql/RowSecurity";
 *
 * // `Migrator.run(modules)`, as the role that is to own the tables.
 * const modules = RowSecurity.migrations([Foundation.module]);
 *
 * console.log(modules.map((module) => module.name)); // ["core", "core.row-security"]
 * ```
 */
export const migrations = (
  modules: ReadonlyArray<Migrator.Module>,
): ReadonlyArray<Migrator.Module> =>
  Array.flatMap(modules, (module) => [
    module,
    {
      name: `${module.name}.row-security`,
      dependsOn: [module.name],
      migrations: Array.map(module.migrations, (migration) => securing(module, migration)),
    },
  ]);

/** The tables with a `tenant_id` that modules leave in place. */
const tablesOf = (modules: ReadonlyArray<Migrator.Module>) =>
  Effect.gen(function* () {
    const statements = Array.flatten(
      yield* Effect.forEach(
        Array.flatMap(modules, (module) => module.migrations),
        textsOf,
        { concurrency: 1 },
      ),
    );
    const tables = yield* tenantTables(statements);
    const gone = Array.getSomes(Array.map(statements, (statement) => nameIn(dropped, statement)));

    return Array.difference(tables, gone);
  });

const Found = Schema.Array(Schema.Struct({ role: Schema.String, name: Schema.String }));

/** Fails unless the policies of each table hold the client's role. */
const verify = Effect.fnUntraced(function* (modules: ReadonlyArray<Migrator.Module>) {
  const { name } = yield* Dialect.current;
  if (name !== "postgres") {
    return yield* new PostgresRequired({ dialect: name });
  }
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* Effect.orDie(
    Effect.flatMap(
      tablesOf(modules),
      Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String))),
    ),
  );
  const found =
    yield* sql`SELECT current_user AS role, name FROM jsonb_array_elements_text(CAST(${tables} AS jsonb)) AS given (name)
    WHERE NOT COALESCE(row_security_active(to_regclass(name)), false)`.withoutTransform.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Found)),
      Effect.catchTags({ SqlError: SqlFailure.raise, SchemaError: Effect.die }),
    );

  return Array.isReadonlyArrayNonEmpty(found)
    ? yield* new NotEnforced({
        role: Array.headNonEmpty(found).role,
        tables: Array.map(found, (row) => row.name),
      })
    : undefined;
});

/**
 * The host's Postgres client, held to the caller's tenant: every statement
 * that runs over it, a repository's or the host's own, sees the rows of the
 * `Tenancy.TenantContext` it runs in, and none without one. Provide it in
 * place of the client to the unit of work and everything that reads, and keep
 * the client itself for `Migrator.run`, as another role.
 *
 * `modules` are those the host migrates. Building the layer checks the
 * database: each of their tables must be there, with policies that hold the
 * client's role, or it is {@link NotEnforced}. Postgres holds neither a
 * superuser, nor a role with `BYPASSRLS`, nor the owner of a table.
 *
 * A statement outside a transaction becomes one of its own. With the `pg`
 * driver that costs no round trip of its own, only the setting. A stream is
 * read whole before its first row, and `reserve` gives a connection with no
 * tenant set.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as RowSecurity from "@thomasfosterau/effect-biz-orm/sql/RowSecurity";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
 *
 * const database = SqlUnitOfWork.layer().pipe(
 *   Layer.provideMerge(RowSecurity.layer([Foundation.module])),
 *   Layer.provideMerge(Testing.layerSqlite), // your own Postgres instead: SQLite is refused
 * );
 *
 * const refused = Effect.void.pipe(
 *   Effect.provide(database),
 *   Effect.catchTag("PostgresRequired", (error) => Effect.succeed(error.message)),
 * );
 * Effect.runPromise(refused).then(console.log);
 * // "Row-level security needs Postgres, and the database is sqlite"
 * ```
 */
export const layer = (
  modules: ReadonlyArray<Migrator.Module>,
): Layer.Layer<
  SqlClient.SqlClient,
  PostgresRequired | NotEnforced | BizError.Unavailable,
  SqlClient.SqlClient | Dialect.Dialect
> =>
  Layer.effect(
    SqlClient.SqlClient,
    Effect.andThen(
      verify(modules),
      Effect.map(Effect.service(SqlClient.SqlClient), TenantClient.make),
    ),
  );

/**
 * Runs an effect for every tenant at once, where row-level security is on:
 * its statements reach every row of the tables that their module lists in
 * `Migrator.Module`'s `acrossTenants`, such as the outbox, and no more of any
 * other table than without it. It is for work that is of no one tenant, like
 * the relay's claims. Without row-level security it changes nothing.
 */
export const acrossTenants: <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R> =
  Effect.provideService(TenantClient.AcrossTenants, true);
