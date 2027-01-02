/**
 * Postgres with row-level security on, as a host would have it: the tables
 * belong to the role of EFFECT_BIZ_PG_URL, and what a suite runs is another
 * role's, over `RowSecurity.layer`. What a suite migrates gets its policies
 * here, so that a new table is held to them with nothing to remember.
 */
import * as PgClient from "@effect/sql-pg/PgClient";
import * as Dialect from "../src/sql/Dialect.ts";
import type * as Migrator from "../src/sql/Migrator.ts";
import * as RowSecurity from "../src/sql/RowSecurity.ts";
import * as SqlUnitOfWork from "../src/sql/SqlUnitOfWork.ts";
import * as Tables from "../src/sql/Tables.ts";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";

/** The role the suites run as: it owns no table of a module's, and policies hold it. */
export const role = "effect_biz_test_app";

/** Every list of the modules' `acrossTenants`: a policy on a table is made only where it is created. */
const acrossTenants = ["outbox", "inbox", "webhook_inbox", "webhook_queue"];

/** Makes the role, and lets it use the case's schema and what is created in it. */
export const granted = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { schema } = yield* Tables.Current;
  const own = sql(Option.getOrElse(schema, () => "public"));
  const name = sql(role);
  // Suites run at once, and one of them makes the role.
  yield* sql`DO ${sql.literal(`$$ BEGIN CREATE ROLE ${role} LOGIN PASSWORD '${role}'; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$`)}`;
  yield* sql.withTransaction(
    Effect.all(
      [
        sql`SELECT pg_advisory_xact_lock(2050713902)`,
        // The workflow engine makes its tables beside the schema, as whoever runs it.
        sql`GRANT USAGE, CREATE ON SCHEMA public TO ${name}`,
        sql`GRANT USAGE, CREATE ON SCHEMA ${own} TO ${name}`,
        sql`ALTER DEFAULT PRIVILEGES IN SCHEMA ${own} GRANT ALL ON TABLES TO ${name}`,
      ],
      { concurrency: 1 },
    ),
  );
}).pipe(Effect.provideService(Statement.CurrentTransformer, undefined));

const isMigration = (writes: ReadonlyArray<SqlUnitOfWork.Write>) =>
  Array.some(writes, ({ statement }) =>
    /^\s*(CREATE|ALTER|DROP)\s|effect_biz_migrations/.test(statement.compile()[0]),
  );

/** The unit of work over the secured client, but for migrations, which the owner commits with their policies. */
const unitOfWork = Effect.fnUntraced(function* () {
  const owner = yield* SqlClient.SqlClient;
  const services = yield* Effect.context<SqlClient.SqlClient | Dialect.Dialect>();
  const owners = yield* Layer.build(SqlUnitOfWork.layer());
  const schema = Option.getOrElse((yield* Tables.Current).schema, () => "public");

  return (app: Context.Context<SqlUnitOfWork.Committer>) => {
    const commit = Context.get(app, SqlUnitOfWork.Committer).commit;
    return SqlUnitOfWork.Committer.of({
      commit: Effect.fnUntraced(function* (writes) {
        if (!isMigration(writes)) {
          return yield* commit(writes);
        }
        const statements = Array.map(writes, ({ statement }) => owner<object>`${statement}`);
        const [, policies] = RowSecurity.migrations([
          {
            name: "suite",
            dependsOn: [],
            acrossTenants,
            migrations: [{ id: "0001", statements: Effect.succeed(statements) }],
          },
        ]);
        const added = yield* Effect.provideContext(
          Effect.flatMap(
            Effect.fromOption(Array.head(policies?.migrations ?? [])).pipe(Effect.orDie),
            (one) => one.statements,
          ),
          services,
        );
        yield* Context.get(owners, SqlUnitOfWork.Committer).commit([
          ...Array.map(writes, (write, index) => ({
            ...write,
            statement: statements[index] ?? write.statement,
          })),
          ...Array.map(added, SqlUnitOfWork.unguarded),
        ]);
        const bare = yield* Effect.orDie(
          owner<{ name: string }>`SELECT c.relname AS name FROM pg_class AS c
            JOIN pg_attribute AS a ON a.attrelid = c.oid AND a.attname = 'tenant_id'
            WHERE c.relkind = 'r' AND c.relnamespace = CAST(${schema} AS regnamespace)
              AND NOT c.relrowsecurity`,
        ).pipe(Effect.provideService(Statement.CurrentTransformer, undefined));

        return Array.isReadonlyArrayNonEmpty(bare)
          ? yield* Effect.die(
              `no policies on ${Array.map(bare, ({ name }) => name).join(", ")}: RowSecurity.migrations missed them`,
            )
          : undefined;
      }),
    });
  };
});

/** The secured client, as the role that owns nothing, of a database whose `modules` were migrated. */
export const layerApp = (url: Redacted.Redacted, modules: ReadonlyArray<Migrator.Module>) => {
  const given = new URL(Redacted.value(url));
  given.username = role;
  given.password = role;
  return RowSecurity.layer(modules).pipe(
    // Two connections, so that what runs at once shares them.
    Layer.provide(PgClient.layer({ url: Redacted.make(given.href), maxConnections: 2 })),
  );
};

/** What a suite runs on, over the owner's client: the secured one, and its unit of work. */
export const secured = (url: Redacted.Redacted) =>
  Layer.unwrap(
    Effect.gen(function* () {
      yield* granted;
      const over = yield* unitOfWork();

      return Layer.effect(
        SqlUnitOfWork.Committer,
        Effect.map(Effect.context<SqlUnitOfWork.Committer>(), over),
      ).pipe(
        Layer.provideMerge(SqlUnitOfWork.layer()),
        Layer.provideMerge(Layer.orDie(layerApp(url, []))),
      );
    }),
  );
