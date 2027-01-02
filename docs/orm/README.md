# Storage on effect-orm

How a module's storage is written in `@thomasfosterau/effect-biz-orm`: declare its tables, and take the migrations, the repository and the queries from them.

It is built on [the SQL foundation](../sql/README.md), which has the [migrator](../sql/migrations.md), the [unit of work](../sql/repositories-and-unit-of-work.md) and the [table names](../sql/migrations.md#table-names), and the tables of core's own records.

The modules whose storage is here:

- [the ledger](ledger.md)
- [inventory](inventory.md)
- [purchasing](purchasing.md)
- [exchange rates](exchange-rates.md)
- [payment terms](payment-terms.md)
- [tax](tax.md)
- [support tickets](service.md)
- [the CRM](crm.md)
- [sales](sales.md)
- [the catalogue](catalogue.md)
- [parties](party.md)
- [approvals, and the engine of durable workflows](workflow.md)
- [configurator](configurator.md)
- [manufacturing](manufacturing.md)
- [human resources](hr.md)
- [assets](assets.md)
- [payroll](payroll.md)

Beside them, `WebhookInbox` keeps which [incoming webhooks](../core/webhooks.md#in-your-database) were acted on, and `SecretStore` keeps [secrets](../core/secrets.md#in-your-database), encrypted.

What each asks of the others, and the policies that allow it, is in [Modules that read each other](reading-others.md).

## A module

An entity's row, a table of lines beside it, and a query over the lines:

```ts
import { Array, Effect, Layer, Schema } from "effect";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Migrations from "@thomasfosterau/effect-biz-orm/Migrations";
import * as Repository from "@thomasfosterau/effect-biz-orm/Repository";
import * as Statements from "@thomasfosterau/effect-biz-orm/Statements";
import * as Tables from "@thomasfosterau/effect-biz-orm/Tables";
import * as Client from "@thomasfosterau/effect-orm/Client";
import * as Database from "@thomasfosterau/effect-orm/Database";
import { eq } from "@thomasfosterau/effect-orm/Expr";

const ReceiptId = Id.make("ReceiptId");
const Line = Schema.Struct({ account: Schema.String, amount: Schema.BigInt });
const Receipt = Schema.Struct({
  id: ReceiptId,
  memo: Schema.String,
  lines: Schema.Array(Line),
  audit: Audit.AuditFields,
});

// One declaration of what is stored.
const tables = Tables.make((declare) => {
  const receipts = declare.entity("receipts", ReceiptId, {
    memo: declare.text(Schema.String),
    lines: declare.json(Schema.Array(Line)),
  });
  const lines = declare.table("receipt_lines", {
    tenantId: declare.id(Tenancy.TenantId),
    receiptId: declare.id(ReceiptId),
    account: declare.text(Schema.String),
    amount: declare.wholeNumber(),
  });
  return {
    receipts,
    lines,
    indexes: [
      ...declare.findIndexes(receipts, { memo: "text" }),
      declare.index(lines, "account_idx", [lines.tenantId, lines.account]),
    ],
  };
});

// What the host gives to `Migrator.run`.
const module = Migrations.make({
  name: "receipts",
  dependsOn: [],
  versions: [
    {
      id: "0001_create_receipts",
      declared: Effect.map(tables, ({ receipts, lines, indexes }) => [receipts, lines, ...indexes]),
    },
  ],
});

const makeReceipts = Effect.gen(function* () {
  const { receipts, lines } = yield* tables;
  const db = yield* Client.make(Database.make("receipts", { receipts, lines }));
  const repository = yield* Repository.make({
    table: receipts,
    entity: Entity.make("Receipt", Receipt),
    filterable: { memo: "text" },
    // Committed with the receipt's own row.
    alongside: (receipt, tenantId) =>
      Effect.map(
        Statements.insertAll(
          lines,
          Array.map(receipt.lines, (line) => ({ ...line, tenantId, receiptId: receipt.id })),
          (some) => db.insert(lines).values(some),
        ),
        Array.map((statement) => ({ statement })),
      ),
  });
  const totals = Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
    Statements.read(
      db
        .select({ account: lines.account, total: Statements.sum(lines.amount) })
        .from(lines)
        .where(eq(lines.tenantId, tenantId))
        .groupBy(lines.account),
    ),
  );
  return { ...repository, totals };
});

const program = Effect.gen(function* () {
  yield* Migrator.run([module]);
  const receipts = yield* makeReceipts;
  yield* receipts.insert({
    id: yield* Id.generate(ReceiptId),
    memo: "Rent",
    lines: [
      { account: "rent", amount: 9007199254740993n },
      { account: "rent", amount: 1n },
    ],
    audit: yield* Audit.created,
  });
  return yield* receipts.totals;
});

const layer = SqlUnitOfWork.layer().pipe(
  Layer.provideMerge(Layer.merge(Testing.layerSqlite, Id.layer)),
);
Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Actor.withActor(Actor.system("example")),
  ),
).then(console.log);
// [ { account: "rent", total: 9007199254740994n } ]
```

`alongside` runs on every write of the entity's row. Where the row can change, delete the lines before inserting them, or insert them only on the write that makes them, as here a receipt is only ever inserted.

## Tables

`declare.entity` adds `id`, `tenant_id` and the audit columns; `declare.table` adds nothing. A column is named by its field in snake_case unless it is `.named(...)`.

| Column                      | Postgres           | SQLite and D1          |
| --------------------------- | ------------------ | ---------------------- |
| `id(schema)`                | `uuid`             | `text`                 |
| `text(schema)`              | `text`             | `text`                 |
| `integer(schema)`           | `integer`          | `integer`              |
| `wholeNumber()`, a `bigint` | `bigint`           | `bigint`, read as text |
| `decimal()`, exact          | `numeric`          | `text`                 |
| `float()`                   | `double precision` | `double precision`     |
| `timestamp()`               | `timestamptz`      | `text`                 |
| `boolean()`                 | `boolean`          | `integer`              |
| `json(schema)`              | `jsonb`            | `text`                 |

`findIndexes` makes the indexes `find` is served by, for the fields it is given. List them there, not from the allow-list, so that a field allowed later does not change a shipped migration.

## Migrations

Each version declares the whole schema as it is then, and its migration is the difference from the version before. To change a table, keep the old declaration as it was, under its version, and add a version with the new one.

- **A shipped version never changes.** The migrator refuses a database whose recorded SQL differs.
- **A drop is refused** unless its version says `destructive: true`. A renamed column is a drop and an add, which loses what was in it.
- **The host creates a Postgres schema**, when it names one.
- **Data is not moved.** A migration here only changes tables.

## Queries

Build a query with effect-orm's `Client`, then:

- `Statements.read(query)` runs it. A database that can't be reached is `Unavailable`; anything else is a defect.
- `Statements.statement(query)` makes a statement to commit in the command's unit of work. effect-orm's own `batch` and `transaction` check no versions on D1, so don't write with them.
- `Statements.insertAll` splits many rows into statements D1 accepts.
- `Statements.sum` adds up a whole-number column exactly.

Filter every query by the tenant. A repository does; a query of your own must, and the package's test databases fail a case that runs one without it.

## A report

`Reports` keeps the facts of one of core's [reports](../core/reports.md) in a table, and adds them up there. Declare the table, give it to the module's migrations, and make the store over it:

```ts
import { BigDecimal, Effect, Layer, Schema } from "effect";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Report from "@thomasfosterau/effect-biz/Report";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Migrations from "@thomasfosterau/effect-biz-orm/Migrations";
import * as Reports from "@thomasfosterau/effect-biz-orm/Reports";
import * as Tables from "@thomasfosterau/effect-biz-orm/Tables";

const Takings = Report.make("example.takings", {
  dimensions: { shop: Schema.String },
  measures: { taken: Report.sum(), sales: Report.count },
});

// Its facts, with an index for each list of dimensions that requests are held to.
const declared = Tables.make((tables) => Reports.declare(tables, "takings", Takings, [["shop"]]));

const module = Migrations.make({
  name: "takings",
  dependsOn: [],
  versions: [
    {
      id: "0001_create_takings",
      declared: Effect.map(declared, ({ table, indexes }) => [table, ...indexes]),
    },
  ],
});

const program = Effect.gen(function* () {
  yield* Migrator.run([module]);
  const store = yield* Effect.flatMap(declared, Reports.make);
  const companyId = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac");
  const sale = (id: string, taken: string) => ({
    id,
    facts: [{ shop: "Sydney", taken: Decimal.make(taken) }],
  });
  const write = (...sales: ReadonlyArray<ReturnType<typeof sale>>) =>
    UnitOfWork.transaction(store.write(companyId, sales));

  yield* write(sale("1", "0.1"), sale("2", "0.3"));
  yield* write(sale("2", "0.2")); // in place of what it was
  const { items } = yield* store.rows({
    companyId,
    dimensions: ["shop"],
    measures: ["taken", "sales"],
  });
  return items.map(({ shop, taken, sales }) => `${shop}: ${BigDecimal.format(taken)} in ${sales}`);
});

const layer = SqlUnitOfWork.layer().pipe(
  Layer.provideMerge(Layer.merge(Testing.layerSqlite, Id.layer)),
);
Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Actor.withActor(Actor.system("example")),
  ),
).then(console.log); // [ "Sydney: 0.3 in 2" ]
```

An amount has up to 12 digits after the point and 18 before it. Another is refused (`orm.report-amount`), never rounded.
