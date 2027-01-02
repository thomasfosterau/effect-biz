# Row-level security

On Postgres, a host can have the database itself refuse a statement the rows of any tenant but the caller's (`./sql/RowSecurity`). It is off unless you turn it on, and it is a second safeguard: every query of effect-biz's names its tenant either way, and this catches one that did not, your own queries of the tables included. SQLite and D1 have no such thing.

It guards against mistakes, not against an attacker who can run SQL of their own: whoever can, can also set the tenant.

## Two roles

Postgres does not apply policies to a superuser, to a role with `BYPASSRLS`, or to the owner of a table. So the role that migrates is not the one the application runs as:

```sql
-- As the role that migrates, and so owns the tables.
CREATE ROLE app LOGIN PASSWORD '…';
GRANT USAGE ON SCHEMA erp TO app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA erp TO app;
-- And on the tables that later migrations add.
ALTER DEFAULT PRIVILEGES IN SCHEMA erp GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app;
```

The [workflow engine](../orm/workflow.md) makes its own tables as the role it runs as, so that role also needs `CREATE` on the schema they go in.

Some hosting providers give the role they make for you `BYPASSRLS`. Connecting as one that skips the policies is refused, as `NotEnforced`.

## Turning it on

1. Migrate `RowSecurity.migrations(modules)` in place of `modules`, as the owner. Each module is followed by one of its own, `<name>.row-security`, with the policies of each table that has a `tenant_id`. That covers the tables of later migrations, and a database that was migrated before you turned it on.
2. Build everything else on `RowSecurity.layer(modules)`, over the application's client. It gives a `SqlClient` that tells Postgres the tenant of each statement.

```ts
import { Effect, Layer } from "effect";
import type { SqlClient } from "effect/sql";
import * as Dialect from "@thomasfosterau/effect-biz-orm/sql/Dialect";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as RowSecurity from "@thomasfosterau/effect-biz-orm/sql/RowSecurity";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";

const modules = [Foundation.module]; // and those you use

// Creates or updates the tables, over the client of their owner: `PgClient.layer({ url: … })`.
const migrate = <E>(owner: Layer.Layer<SqlClient.SqlClient, E>) =>
  Migrator.run(RowSecurity.migrations(modules)).pipe(
    Effect.provide(
      SqlUnitOfWork.layer().pipe(Layer.provideMerge(Dialect.layer), Layer.provideMerge(owner)),
    ),
  );

// What the modules' layers are built on, over the client of the application's role.
const databaseOf = <E>(app: Layer.Layer<SqlClient.SqlClient, E>) =>
  SqlUnitOfWork.layer().pipe(
    Layer.provideMerge(RowSecurity.layer(modules)),
    Layer.provideMerge(Dialect.layer),
    Layer.provideMerge(app),
  );
```

Building the layer checks each table of `modules`. One that is missing or has no policies, or whose policies the role skips, is `NotEnforced`, so an application that would run unprotected does not start. Migrate before you deploy.

Keep both steps once you have taken them. To turn it off, run `ALTER TABLE … DISABLE ROW LEVEL SECURITY` on the tables yourself: with the policies there and a plain client, the application's role reads no rows.

## What changes

- **The tenant is the one in the context** (`Tenancy.TenantContext`). A statement that runs without one sees no rows, and one that inserts fails. That is so for your own SQL on effect-biz's tables too.
- **Every statement runs in a transaction that first sets the tenant**, for that transaction only, so nothing is left on a pooled connection. With `@effect/sql-pg` the setting travels with the statement, in one round trip; another Postgres driver takes three more.
- **Some lists are slower.** Postgres checks the policy before any condition whose operator might leak a row's contents, and then can't use an index for it: the JSON conditions on extension fields, and a range of amounts.
- **A stream is read whole** before its first row.
- **`reserve` gives a connection with no tenant set**, and so does a driver's own service, such as `PgClient`.

## Across tenants

Some work is of no one tenant: the relay claims every tenant's events, and `purge` clears them. It runs in `RowSecurity.acrossTenants`, which reaches every tenant's rows in the tables that their module lists for it (`acrossTenants` in `Migrator.Module`), and in no other. Today those are the outbox, the inbox and the webhook inbox.

Anything else across tenants, such as a report of your own over all of them, needs the owner's client, or a role with `BYPASSRLS`.

Not covered, as they have no `tenant_id`: the outbox's deliveries (which subscriber handled which event, and the error's message if it failed), `Migrator`'s record, and the workflow engine's own tables, where a run's tenant is in its payload.
