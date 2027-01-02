/**
 * Brings the schema of every effect-biz module a host installs up to date,
 * in dependency order, on Postgres, SQLite and Cloudflare D1.
 *
 * A package exports its {@link Module}: a name, the modules whose tables it
 * needs, and its {@link Migration}s in order. {@link run} applies those the
 * database does not have, each in one atomic batch with its row in the
 * `effect_biz_migrations` table, and {@link plan} says what it would apply.
 *
 * A migration is a list of statements, not an effect that runs them: D1 has
 * no interactive transactions, so only a list can be atomic there, and the
 * list is what the recorded checksum is of. A migration that was applied and
 * has changed since is a {@link MigrationChanged}, and nothing runs.
 *
 * See {@link run} for an example.
 *
 * @module
 */

import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";
import * as Column from "./Column.js";
import * as Dialect from "./Dialect.js";
import * as SqlFailure from "./internal/sqlFailure.js";
import * as SqlUnitOfWork from "./SqlUnitOfWork.js";
import * as Tables from "./Tables.js";

/** One step of a module's schema. Never edit one that a release has shipped: add another after it. */
export interface Migration {
  /** Its name, unique within the module, e.g. `"0001_create_parties"`. */
  readonly id: string;
  /**
   * Builds its statements for the current dialect, and runs none. They commit
   * together, so none may be one that Postgres refuses in a transaction
   * (`CREATE INDEX CONCURRENTLY`).
   */
  readonly statements: Effect.Effect<
    ReadonlyArray<Statement.Statement<object>>,
    never,
    SqlClient.SqlClient | Dialect.Dialect
  >;
}

/** A package's migrations: what it exports for the host to {@link run}. */
export interface Module {
  /** The module's name, unique among those the host installs, e.g. `"parties"`. */
  readonly name: string;
  /** The names of the modules whose migrations must be applied before this one's. */
  readonly dependsOn: ReadonlyArray<string>;
  /** Its migrations, in the order they are applied. */
  readonly migrations: ReadonlyArray<Migration>;
  /**
   * The tables (by their own names, `"outbox"`) that some of the module's
   * work reaches for every tenant at once, with
   * `RowSecurity.acrossTenants`. A table is listed from the migration that
   * creates it on: this is part of what `RowSecurity.migrations` makes of it.
   */
  readonly acrossTenants?: ReadonlyArray<string>;
}

/** A migration by name: its module's, and its own. */
export interface Applied {
  /** The module it belongs to. */
  readonly module: string;
  /** Its id within the module. */
  readonly id: string;
}

/** A migration {@link run} would apply. */
export interface Planned extends Applied {
  /** The checksum it would be recorded with: the SHA-256 of its statements. */
  readonly checksum: string;
  /** The SQL it would run. */
  readonly statements: ReadonlyArray<string>;
}

/** Raised when a module depends on one that was not given. */
export class MissingModule extends Schema.TaggedError<
  MissingModule,
  { readonly brand: unique symbol }
>()("MissingModule", {
  /** The module that is missing. */
  module: Schema.String,
  /** The module that depends on it. */
  requiredBy: Schema.String,
}) {
  /** A message naming both modules. */
  override get message(): string {
    return `The migrations of "${this.requiredBy}" depend on the module "${this.module}", which was not given`;
  }
}

/** Raised when modules depend on each other, so none can go first. */
export class ModuleCycle extends Schema.TaggedError<
  ModuleCycle,
  { readonly brand: unique symbol }
>()("ModuleCycle", {
  /** The modules in the cycle, and any that depend on it. */
  modules: Schema.Array(Schema.String),
}) {
  /** A message naming the modules. */
  override get message(): string {
    return `The migrations of these modules depend on each other: ${this.modules.join(", ")}`;
  }
}

/** Raised when two modules, or two migrations of one module, have the same name. */
export class DuplicateName extends Schema.TaggedError<
  DuplicateName,
  { readonly brand: unique symbol }
>()("DuplicateName", {
  /** The repeated name: a module's, or `module/id` for a migration. */
  repeated: Schema.String,
}) {
  /** A message with the repeated name. */
  override get message(): string {
    return `Two modules or migrations are named "${this.repeated}"`;
  }
}

/** Raised when an applied migration's statements are not those that were applied. */
export class MigrationChanged extends Schema.TaggedError<
  MigrationChanged,
  { readonly brand: unique symbol }
>()("MigrationChanged", {
  /** The migration's module. */
  module: Schema.String,
  /** The migration's id. */
  id: Schema.String,
}) {
  /** A message naming the migration. */
  override get message(): string {
    return `The migration "${this.module}/${this.id}" has changed since it was applied: restore it, and make the change in a new migration`;
  }
}

/** Raised when the database refuses a migration, which leaves nothing of it behind. */
export class MigrationFailed extends Schema.TaggedError<
  MigrationFailed,
  { readonly brand: unique symbol }
>()("MigrationFailed", {
  /** The migration's module. */
  module: Schema.String,
  /** The migration's id. */
  id: Schema.String,
  /** The database's error, which may quote a stored value. */
  cause: Schema.Defect(),
}) {
  /** A message naming the migration, without the database's own. */
  override get message(): string {
    return `The migration "${this.module}/${this.id}" failed, and was rolled back`;
  }
}

/** Why the given modules cannot be migrated, whatever the database holds. */
export type InvalidModules = MissingModule | ModuleCycle | DuplicateName;

/** The first name that is there twice. */
const repeated = (names: ReadonlyArray<string>): Option.Option<string> =>
  Array.findFirst(names, (name, index) => names.indexOf(name) !== index);

/** The modules with each after those it depends on, and otherwise in the order given. */
const inOrder = (
  modules: ReadonlyArray<Module>,
): Result.Result<ReadonlyArray<Module>, ModuleCycle> => {
  const place = (
    placed: ReadonlyArray<Module>,
    left: ReadonlyArray<Module>,
  ): Result.Result<ReadonlyArray<Module>, ModuleCycle> => {
    if (Array.isReadonlyArrayEmpty(left)) {
      return Result.succeed(placed);
    }
    const isPlaced = (name: string) => Array.some(placed, (module) => module.name === name);
    return Option.match(
      Array.findFirst(left, (module) => Array.every(module.dependsOn, isPlaced)),
      {
        onNone: () =>
          Result.fail(new ModuleCycle({ modules: Array.map(left, (module) => module.name) })),
        onSome: (next) =>
          place(
            Array.append(placed, next),
            Array.filter(left, (module) => module !== next),
          ),
      },
    );
  };
  return place([], modules);
};

/** Checks the modules' names and dependencies, and puts them in order. */
const ordered = (
  modules: ReadonlyArray<Module>,
): Result.Result<ReadonlyArray<Module>, InvalidModules> => {
  const names = Array.map(modules, (module) => module.name);
  const duplicate = Option.orElse(repeated(names), () =>
    repeated(
      Array.flatMap(modules, (module) =>
        Array.map(module.migrations, (migration) => `${module.name}/${migration.id}`),
      ),
    ),
  );
  const missing = Array.flatMap(modules, (module) =>
    Array.map(
      Array.filter(module.dependsOn, (name) => !Array.contains(names, name)),
      (name) => new MissingModule({ module: name, requiredBy: module.name }),
    ),
  );
  return Option.match(duplicate, {
    onSome: (name) => Result.fail(new DuplicateName({ repeated: name })),
    onNone: () =>
      Option.match(Array.head(missing), {
        onSome: (error) => Result.fail(error),
        onNone: () => inOrder(modules),
      }),
  });
};

/** A migration ready to apply: its plan, and the statements themselves. */
interface Step {
  readonly planned: Planned;
  readonly statements: ReadonlyArray<Statement.Statement<object>>;
}

const encoder = new TextEncoder();

/** A statement as its checksum reads it: its SQL and its parameters. */
const textOf = (statement: Statement.Statement<object>): string => {
  const [text, params] = statement.compile(true);
  return `${text.replace(/\s+/g, " ").trim()}\n${Formatter.format(params)}`;
};

/**
 * The SHA-256 of a migration's compiled statements and their parameters, as
 * hex. Runs of white space count as one, so reindenting the source changes
 * nothing.
 */
const checksumOf = (statements: ReadonlyArray<Statement.Statement<object>>) =>
  Effect.map(
    Effect.orDie(
      Effect.tryPromise({
        try: () =>
          crypto.subtle.digest("SHA-256", encoder.encode(Array.map(statements, textOf).join("\n"))),
        catch: (cause) => new Cause.UnknownError(cause),
      }),
    ),
    (digest) =>
      Array.map(Array.fromIterable(new Uint8Array(digest)), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join(""),
  );

const stepOf = (module: Module, migration: Migration) =>
  Effect.gen(function* () {
    const statements = yield* migration.statements;
    const planned: Planned = {
      module: module.name,
      id: migration.id,
      checksum: yield* checksumOf(statements),
      statements: Array.map(statements, (statement) => statement.compile(true)[0]),
    };

    return { planned, statements };
  });

const keyOf = ({ module, id }: Applied): string => `${module}/${id}`;

const Recorded = Schema.Struct({
  module: Schema.String,
  id: Schema.String,
  checksum: Schema.String,
});

/** The checksum of each applied migration; none when the table is not there yet. */
const recorded = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const table = yield* Tables.name("migrations");
  const present = yield* yield* Dialect.match({
    postgres: () =>
      sql`SELECT 1 AS present WHERE to_regclass(${sql`${sql(table)}`.compile(true)[0]}) IS NOT NULL`,
    sqlite: () =>
      sql`SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ${table}`,
    d1: () => sql`SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ${table}`,
  });
  const rows = Array.isReadonlyArrayEmpty(present)
    ? Option.none()
    : Option.some(yield* sql`SELECT module, id, checksum FROM ${sql(table)}`.withoutTransform);
  return yield* Effect.transposeOption(
    Option.map(rows, (found) =>
      Effect.map(
        Effect.orDie(Schema.decodeUnknownEffect(Schema.Array(Recorded))(found)),
        (decoded) => HashMap.fromIterable(Array.map(decoded, (row) => [keyOf(row), row.checksum])),
      ),
    ),
  );
}).pipe(Effect.catchTag("SqlError", SqlFailure.raise));

/** Whether a step is recorded as applied; {@link MigrationChanged} when with other statements. */
const isApplied = (
  checksums: HashMap.HashMap<string, string>,
  { planned }: Step,
): Effect.Effect<boolean, MigrationChanged> =>
  Option.match(HashMap.get(checksums, keyOf(planned)), {
    onNone: () => Effect.succeed(false),
    onSome: (checksum) =>
      checksum === planned.checksum
        ? Effect.succeed(true)
        : Effect.fail(new MigrationChanged({ module: planned.module, id: planned.id })),
  });

/** What is there to apply, in order, and whether the table that records it is there. */
const pending = (modules: ReadonlyArray<Module>) =>
  Effect.gen(function* () {
    const sorted = yield* Effect.fromResult(ordered(modules));
    const steps: ReadonlyArray<Step> = yield* Effect.forEach(
      Array.flatMap(sorted, (module) =>
        Array.map(module.migrations, (migration) => stepOf(module, migration)),
      ),
      (step) => step,
      { concurrency: 1 },
    );
    const checksums = yield* recorded;
    const left = yield* Effect.filter(
      steps,
      (step) =>
        Effect.map(
          isApplied(Option.getOrElse(checksums, HashMap.empty<string, string>), step),
          (applied) => !applied,
        ),
      { concurrency: 1 },
    );

    return { steps: left, hasTable: Option.isSome(checksums) };
  });

/**
 * The migrations {@link run} would apply, in order, with their SQL: a dry
 * run, which writes nothing. It fails as `run` would before its first write.
 */
export const plan = (
  modules: ReadonlyArray<Module>,
): Effect.Effect<
  ReadonlyArray<Planned>,
  InvalidModules | MigrationChanged | BizError.Unavailable,
  SqlClient.SqlClient | Dialect.Dialect
> => Effect.map(pending(modules), ({ steps }) => Array.map(steps, (step) => step.planned));

/**
 * What a batch starts with: on Postgres, a wait for any other migrator's
 * batch, on a lock its commit or rollback releases. Two `CREATE TABLE IF NOT
 * EXISTS` can otherwise both find no table, and one then fails.
 */
const exclusively = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const none: ReadonlyArray<SqlUnitOfWork.Write> = [];
  return yield* Dialect.match({
    postgres: () => [SqlUnitOfWork.unguarded(sql`SELECT pg_advisory_xact_lock(2050713901)`)],
    sqlite: () => none,
    d1: () => none,
  });
});

const createTable = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const committer = yield* SqlUnitOfWork.Committer;
  const dialect = yield* Dialect.current;
  const table = yield* Tables.name("migrations");
  yield* committer
    .commit([
      ...(yield* exclusively()),
      SqlUnitOfWork.unguarded(sql`CREATE TABLE IF NOT EXISTS ${sql(table)} (
        module text NOT NULL,
        id text NOT NULL,
        checksum text NOT NULL,
        applied_at ${sql.literal(dialect.timestampType)} NOT NULL,
        PRIMARY KEY (module, id)
      )`),
    ])
    .pipe(Effect.catchTag("ConcurrencyConflict", Effect.die));
});

/**
 * Applies one step in one batch, its record first: a migrator that applied it
 * since the plan was made leaves that insert writing nothing, which rolls the
 * batch back before the step's own statements count.
 */
const apply = (step: Step) =>
  Effect.gen(function* () {
    const { module, id, checksum } = step.planned;
    const sql = yield* SqlClient.SqlClient;
    const committer = yield* SqlUnitOfWork.Committer;
    const columns = yield* Column.columns;
    const table = yield* Tables.name("migrations");
    const appliedAt = yield* Effect.orDie(
      Effect.flatMap(DateTime.now, Schema.encodeEffect(columns.timestamp)),
    );
    const record = SqlUnitOfWork.guarded(
      sql`INSERT INTO ${sql(table)} (module, id, checksum, applied_at)
        VALUES (${module}, ${id}, ${checksum}, ${appliedAt})
        ON CONFLICT (module, id) DO NOTHING RETURNING id`,
      {
        conflict: Effect.succeed(
          new BizError.ConcurrencyConflict({
            entity: "Migration",
            id: keyOf(step.planned),
            expected: 0,
            actual: 1,
          }),
        ),
      },
    );
    return yield* committer
      .commit([
        ...(yield* exclusively()),
        record,
        ...Array.map(step.statements, SqlUnitOfWork.unguarded),
      ])
      .pipe(
        Effect.as(Option.some<Applied>({ module, id })),
        Effect.catchDefect((defect) =>
          SqlError.isSqlError(defect)
            ? Effect.fail(new MigrationFailed({ module, id, cause: defect }))
            : Effect.die(defect),
        ),
        Effect.catchTag("ConcurrencyConflict", () =>
          Effect.flatMap(recorded, (checksums) =>
            Effect.as(
              isApplied(Option.getOrElse(checksums, HashMap.empty<string, string>), step),
              Option.none<Applied>(),
            ),
          ),
        ),
      );
  }).pipe(
    Effect.withSpan("Migrator.apply", {
      attributes: { module: step.planned.module, migration: step.planned.id },
    }),
  );

/**
 * Applies every migration of `modules` the database does not have, each
 * module after those it depends on, and returns those it applied: none when
 * the schema is up to date. Run it as the host starts, before any repository
 * layer is used.
 *
 * Each migration commits on its own, so a {@link MigrationFailed} leaves
 * those before it applied, and running again continues from there. Several
 * instances may run it at once: each migration is applied by one of them. A
 * migration the database has but `modules` lacks is left alone, so an older
 * instance keeps running while a newer one is deployed.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import { SqlClient } from "effect/sql";
 * import * as Dialect from "@thomasfosterau/effect-biz-orm/sql/Dialect";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
 * import * as Tables from "@thomasfosterau/effect-biz-orm/sql/Tables";
 * import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
 *
 * const notes: Migrator.Module = {
 *   name: "notes",
 *   dependsOn: [],
 *   migrations: [
 *     {
 *       id: "0001_create_notes",
 *       statements: Effect.gen(function* () {
 *         const sql = yield* SqlClient.SqlClient;
 *         const { idType } = yield* Dialect.current;
 *         const table = yield* Tables.name("notes");
 *         return [
 *           sql`CREATE TABLE ${sql(table)} (id ${sql.literal(idType)} PRIMARY KEY, body text NOT NULL)`,
 *         ];
 *       }),
 *     },
 *   ],
 * };
 *
 * const program = Effect.gen(function* () {
 *   const first = yield* Migrator.run([notes]);
 *   const second = yield* Migrator.run([notes]);
 *   return [first, second];
 * });
 *
 * const layer = SqlUnitOfWork.layer().pipe(Layer.provideMerge(Testing.layerSqlite));
 * Effect.runPromise(program.pipe(Effect.provide(layer))).then(console.log);
 * // [ [ { module: "notes", id: "0001_create_notes" } ], [] ]
 * ```
 */
export const run = (
  modules: ReadonlyArray<Module>,
): Effect.Effect<
  ReadonlyArray<Applied>,
  InvalidModules | MigrationChanged | MigrationFailed | BizError.Unavailable,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> =>
  Effect.gen(function* () {
    const { steps, hasTable } = yield* pending(modules);
    if (Array.isReadonlyArrayEmpty(steps)) {
      return [];
    }
    if (!hasTable) {
      yield* createTable();
    }

    return Array.getSomes(yield* Effect.forEach(steps, apply, { concurrency: 1 }));
  }).pipe(Effect.withSpan("Migrator.run"));
