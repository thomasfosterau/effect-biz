# SQL storage

The SQL foundation of `@thomasfosterau/effect-biz-orm`: the `Dialect` service (`postgres`, `sqlite` or `d1`, derived from the `SqlClient` you provide) and the column codecs (decimals, timestamps, JSON, branded ids, nullable `Option`s) every domain module's storage is built from, the SQL unit of work and a repository helper over them, the tables of core's own records, and in-process test databases. A module declares its tables with effect-orm, on top of it: see [Storage on effect-orm](../orm/README.md).

`SqlClient` comes from `effect/sql`. Bring the client for your database: `@effect/sql-pg`, `@effect/sql-d1`, `@effect/sql-libsql`, `@effect/sql-sqlite-node`, …. Two are optional peers (`^4.0.0`): `@effect/sql-sqlite-node` for `./sql/Testing` (it runs on `node:sqlite`, so Node 22.13 or later, with no native build) and `@effect/sql-pg` for `./sql/TestingPostgres`.

## Example

```ts
import { BigDecimal, DateTime, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import * as Column from "@thomasfosterau/effect-biz-orm/sql/Column";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";

const program = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* Column.columns; // the codecs of the current dialect
  const Row = Schema.Struct({ amount: columns.decimal, postedAt: columns.timestamp }).pipe(
    Schema.encodeKeys({ postedAt: "posted_at" }),
  );

  yield* sql`CREATE TABLE entries (amount TEXT NOT NULL, posted_at TEXT NOT NULL)`;
  yield* SqlSchema.void({
    Request: Row,
    execute: (row) => sql`INSERT INTO entries ${sql.insert(row)}`,
  })({
    amount: BigDecimal.fromStringUnsafe("12345678901234567890.01"),
    postedAt: DateTime.makeUnsafe("2026-11-12T00:00:00Z"),
  });
  const rows = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () => sql`SELECT * FROM entries`,
  })(undefined);
  return rows.map((row) => BigDecimal.format(row.amount));
});

Effect.runPromise(program.pipe(Effect.provide(Testing.layerSqlite))).then(console.log); // ["12345678901234567890.01"]
```

## Entry points

The column conventions and the dialect notes are in the guide [`docs/sql/columns-and-dialects.md`](columns-and-dialects.md); the repository helper, the batch commit and its guards per dialect in [`docs/sql/repositories-and-unit-of-work.md`](repositories-and-unit-of-work.md); core's own entities in [`docs/sql/core-tables.md`](core-tables.md); creating and updating the tables in [`docs/sql/migrations.md`](migrations.md); having Postgres hold every statement to its tenant in [`docs/sql/row-level-security.md`](row-level-security.md).

| Subpath | Purpose |
| --- | --- |
| `./sql/Dialect` | The `Dialect` service: `postgres`, `sqlite` or `d1` and the facts that differ (column types, interactive transactions, row locks), derived from the `SqlClient` (`layer`, `fromClient`) or stated (`layerAs`); `match`; `UnsupportedDialect`. |
| `./sql/Column` | The column codecs: `decimal`, `timestamp`, `json`, `id`, `nullable`, gathered per dialect by `make` and `columns`. |
| `./sql/SqlUnitOfWork` | Core's `UnitOfWork` over SQL: `layer` (one `withTransaction` per batch on Postgres and SQLite; on D1 one atomic `Batch`, each guard a statement that raises when unmet), `layerBatch`; the staged `Write` (`guarded`, `unguarded`, `stage`, `journal`), the `Committer`, the `Batch` port a D1 host provides, `BatchRequired`. |
| `./sql/SqlRepository` | `make`: a whole `Repository.Port` over one table of a core `Entity`, tenant-scoped, decoded through `Schema`, with version-guarded writes staged into the unit of work, core's `Query` translated to `WHERE` / `ORDER BY` over an allow-list (`Kind`) and keyset paging with core's cursors. |
| `./sql/Migrator` | `run`: applies every migration of the installed modules the database lacks, in dependency order, each in one batch; `plan`, its dry run; the `Module` and `Migration` a module exports. |
| `./sql/Foundation` | `module`: the migrations of core's own tables, which every domain module's depend on. |
| `./sql/RowSecurity` | Opt-in row-level security on Postgres: `migrations`, which adds the policies to every module's tables; `layer`, the client that sets the caller's tenant with each statement; `acrossTenants`. |
| `./sql/SqlAttachments` | Core's `AttachmentRepository`; the bytes are in the host's `BlobStore`. |
| `./sql/SqlAuditTrail` | Core's `AuditTrail`. |
| `./sql/SqlCompanies` | Core's `CompanyRepository`. |
| `./sql/SqlNumberSequences` | Core's `NumberSequences` and `SequenceDefinitions`. |
| `./sql/SqlNotes` | Core's `NoteRepository`. |
| `./sql/SqlOutbox` | Core's `Outbox` and `Inbox`; `purge`, which deletes the events every subscriber has handled. |
| `./sql/Tables` | What the tables are called: `name`, and `layer` to change the `effect_biz_` prefix or set a Postgres schema. |
| `./sql/Testing` | `layerSqlite`: a fresh in-memory SQLite database with its `Dialect`, for unit suites; `layerBatch`: a `SqlUnitOfWork.Batch` with D1's semantics over it, to run D1's commit in-process. Needs the optional peer `@effect/sql-sqlite-node`. |
| `./sql/TestingPostgres` | `layerPostgres`: the scratch Postgres database at `EFFECT_BIZ_PG_URL`, for opt-in suites. Needs the optional peer `@effect/sql-pg`. |
