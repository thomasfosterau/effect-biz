# `@thomasfosterau/effect-biz-orm/sql`

The SQL foundation that every module's storage is built on: the `Dialect` service, the column codecs, the SQL unit of work (`./SqlUnitOfWork`), the repository helper (`./SqlRepository`) and the migrator (`./Migrator`), on Postgres, SQLite and Cloudflare D1. Guides: [`docs/sql/`](../../../../docs/sql/).

## Boundary

Imports only core's foundation and what core is built on (effect-domain, effect-ext), and nothing else of this package, effect-orm included. No ERP domain vocabulary. Only `./Testing` (SQLite) and `./TestingPostgres` import a client package (optional peers); everything else works with whichever `SqlClient` the host provides.

## Invariants

- **Every layer requires only `SqlClient` and `Dialect`**, plus this module's `SqlUnitOfWork.Committer` and, on D1, the `SqlUnitOfWork.Batch` port the host fills.
- **The dialect is derived**: `Dialect.layer` reads the client's compiler and `driver` (`"d1"`); `Dialect.layerAs` states it for a client without `driver`.
- **One statement shape for every dialect**: no row locks, `SELECT … FOR UPDATE`, savepoints or interactive transactions, which D1 lacks. `Dialect.match` branches only where SQL text differs.
- **Columns**: snake_case (mapped with `Schema.encodeKeys` or `SqlRepository.make`'s column map, never the client's name transforms); `tenant_id` on every business table, `company_id` on company-owned ones; `version` and the audit columns; the UUIDv7 id as primary key. Decimals are `numeric` / text, never a float type.
- **Rows cross the boundary through `Schema`** built from `./Column`; a JavaScript `number` never reaches a monetary column.
- **A commit is one atomic batch of guarded statements.** Postgres and SQLite run it in one `withTransaction`, counting each guarded statement's returned rows; D1 runs it as one `Batch` with a guard statement after each guarded write that raises when `changes()` is wrong. A nested transaction joins the outer one.
- **An outage is `BizError.Unavailable`** (`service: "Database"`), decided only by `internal/sqlFailure`'s `raise`: a connection, authentication, lock, timeout, deadlock or serialisation failure, and the Postgres and D1 errors their clients leave unclassified. Any other `SqlError` (bad SQL, a missing table, a broken constraint) and an undecodable stored row are defects. `Unavailable` at commit is never retried, since the batch may have applied. Only a deadlock or a serialisation failure (`isRolledBack`) guarantees that the batch rolled back: the commit fails with `UnitOfWork.RolledBack`, the command runs again from its load step, and it is `Unavailable` after the last attempt. The driver's message is never logged.
- **A list is one parameter on SQLite and D1** (`IN (SELECT value FROM json_each(?))`): D1 allows a statement 100 parameters. D1 also limits a `LIKE` pattern to 50 bytes, so `search` uses `instr`.
- **A repository is `SqlRepository.make`, or follows it**: every read filters by the tenant; every write is core's `Entity.repository`, decided by effect-domain against a fresh read, then stages one guarded `INSERT … ON CONFLICT DO NOTHING RETURNING id` or `UPDATE … WHERE … AND version = ? RETURNING id`.
- **`find` agrees with core's `Query.run`** and shares its cursors; `SqlRepository.indexes` indexes exactly the expressions it orders by (`internal/query`'s `ordered`); only `filterable` fields may be filtered or sorted. The suites check every case against `Query.run`.
- **A condition or a table a domain module needs of its own** goes through `findWhere` and `alongside` (a list, or an effect that builds one), never a second repository.
- **Never edit a migration that a release has shipped**; add another. `Migrator` refuses a changed checksum. A migration is a list of statements, committed in one batch with its record; only additive changes within a minor version.
- **Row-level security is the client's, and no module's** (`./RowSecurity`): a host that turns it on gets policies for every `CREATE TABLE` with a `tenant_id` in any module's migrations, and a `SqlClient` that sets the caller's tenant with each statement. So every statement of a tenant's rows runs with `TenantContext` in its fiber's context, a commit's too. Work that is of no one tenant runs in `RowSecurity.acrossTenants`, and its module lists the table in `acrossTenants` from the migration that creates it. The SQL of a policy never changes: a shipped migration's checksum is of it.
- **Core's own tables are `Foundation.module`** (`"core"`); a domain module's module depends on it. An outbox claim is one statement whose upsert checks again that the delivery is due; `purge` never deletes an event with a dead or unfinished delivery.
- **Every table is named by `Tables.name`**, in migrations and in repositories.
- **Tests are hermetic**: SQLite in memory (`node:sqlite`); the Postgres suites skip unless `EFFECT_BIZ_PG_URL` is set; D1's batch commit is exercised on SQLite (`Testing.layerBatch`).

## Terms

- **Driver** — `SqlClient.driver` (`"pg"`, `"sqlite-node"`, `"d1"`); it tells D1 from other SQLite clients.
- **Write / guard** — a statement staged into the journal, and the rows it must write for the batch to commit (`SqlUnitOfWork.guarded`; `unguarded` for an append).
- **Allow-list** — `SqlRepository.make`'s `filterable`: the fields `find` may use, each with its `Kind`.
