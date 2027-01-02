# Migrations

How a package ships its tables, and how a host creates and updates them with `./Migrator`, on Postgres, SQLite and Cloudflare D1.

## In the host

Give `run` a module for each package you use, and `Foundation.module` for [core's own tables](core-tables.md), which they depend on.

`Migrator.run(modules)` applies every migration the database does not have, each module after those it depends on, and returns those it applied. Run it as the application starts, before any repository layer is used. `Migrator.plan(modules)` returns what `run` would apply, with its SQL, and writes nothing.

```ts
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import * as Dialect from "@thomasfosterau/effect-biz-orm/sql/Dialect";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Tables from "@thomasfosterau/effect-biz-orm/sql/Tables";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";

// What a package exports.
const notes: Migrator.Module = {
  name: "notes",
  dependsOn: [],
  migrations: [
    {
      id: "0001_create_notes",
      statements: Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { idType } = yield* Dialect.current;
        const table = yield* Tables.name("notes");
        return [
          sql`CREATE TABLE ${sql(table)} (id ${sql.literal(idType)} PRIMARY KEY, body text NOT NULL)`,
        ];
      }),
    },
  ],
};

// What the host runs.
const program = Effect.gen(function* () {
  const planned = yield* Migrator.plan([notes]);
  const applied = yield* Migrator.run([notes]);
  const again = yield* Migrator.run([notes]);
  return [planned.length, applied, again];
});

const layer = SqlUnitOfWork.layer().pipe(Layer.provideMerge(Testing.layerSqlite));
Effect.runPromise(program.pipe(Effect.provide(layer))).then(console.log);
// [ 1, [ { module: "notes", id: "0001_create_notes" } ], [] ]
```

- **One batch each.** A migration's statements and its row in `effect_biz_migrations` (module, id, checksum, time) commit together through the [unit of work's committer](repositories-and-unit-of-work.md#the-commit-per-dialect): a transaction on Postgres and SQLite, one `batch()` on D1. A failure rolls that migration back, keeps those before it, and is a `MigrationFailed` naming it; the next run continues from there.
- **Several instances may start at once.** Each migration's batch starts with its row's insert, so an instance that finds it there rolls back and goes on. On Postgres a batch first takes a transaction-level advisory lock, which also works behind a connection pooler.
- **An older instance keeps running.** A migration the database has but the given modules lack is left alone.

| Error | Meaning |
| --- | --- |
| `MissingModule` | a module depends on one that was not given; it names both |
| `ModuleCycle` | modules depend on each other |
| `DuplicateName` | two modules, or two migrations of one, have the same name |
| `MigrationChanged` | an applied migration's statements are not those that were applied; nothing runs |
| `MigrationFailed` | the database refused a migration; `cause` is its error, which may quote a stored value |
| `Unavailable` | the database [cannot be reached](repositories-and-unit-of-work.md#database-failures) |

## Table names

Every table is named by `Tables.name`: `effect_biz_` and its own name, so it can live beside the host's. `Tables.layer({ prefix, schema })` changes the prefix, or puts the tables in a Postgres schema, which the host creates. Provide the same layer to the migrator and to every repository layer. Changing it later does not rename tables: the migrator would create new, empty ones.

## In a package

- **Depend on `"core"`** (`Foundation.module`), and on each package whose tables yours need.
- **Never edit a migration a release has shipped**: add another after it. The checksum is of the SQL and its parameters on that dialect, with runs of white space counted as one, so an edit is a `MigrationChanged` in every database that has it.
- **`statements` builds SQL and runs none.** A list of statements is all D1 can commit atomically, and it is what the checksum and `plan` are of. Move data with `INSERT … SELECT` and `UPDATE`.
- **Only additive changes within a minor version**: an older instance may still be running.
- **Name the fields given to `SqlRepository.indexes`**, or write the `CREATE INDEX` out: without them, a field allow-listed later would change the migration.
- **No statement Postgres refuses in a transaction**, such as `CREATE INDEX CONCURRENTLY`.
