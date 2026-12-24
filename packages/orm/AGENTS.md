# @thomasfosterau/effect-biz-orm

Stores effect-biz's records in the host's database, on [effect-orm](https://github.com/thomasfosterau/effect-orm). Core defines the services; this package is one provider of them. Today it holds the base each module's storage is built on. Guide: [`docs/orm/`](../../docs/orm/README.md).

## Boundary

Imports core's foundation and its `./sql` modules, `./sql/StorageInternal` included; core never imports this package. A module's storage is a directory, `src/<module>/`, with its tables, migrations and service layers; it holds no rule of the domain, which stays in core. effect-orm's types may appear in this package's declarations, never in core's.

## Invariants

- **One declaration.** A table is declared once, with `Tables.make`; its migrations, repository and queries all come from it. No hand-written `CREATE TABLE`.
- **A shipped version never changes.** `Migrator` checks a checksum of the SQL, which effect-orm renders, so effect-orm is pinned exactly, and `tests/Migrations.test.ts` holds what it renders. Never update those snapshots to make an upgrade pass. A new version declares the whole schema again and is a diff from the one before.
- **Writes go through core's unit of work only**: `Repository`, its `alongside`, or `Statements.statement` staged as a guarded write. effect-orm's `db.batch`, `db.transaction` and live migrator are not used: on D1 a stale update in `db.batch` commits the rest of the batch, and the other two need an interactive transaction.
- **Reads go through `Statements.read`**, so an outage is `Unavailable` and anything else a defect. Every query of a tenant's rows filters by `tenantId`: effect-orm does not add it.
- **At most 100 parameters a statement** (D1): insert many rows with `Statements.insertAll`.
- **Exact numbers.** A decimal is `declare.decimal`, a whole number that may pass 2^53 `declare.wholeNumber`, and a sum `Statements.sum`: each travels as text.
- **`findIndexes` must match what core's `find` orders by**; the suite checks the query plan.

## Tests

`tests/vouchers.ts` is a sample module with what a ledger asks of storage. `tests/suite.ts` runs it on SQLite, on D1's batch commit (simulated on SQLite) and, with `EFFECT_BIZ_PG_URL`, on Postgres.
