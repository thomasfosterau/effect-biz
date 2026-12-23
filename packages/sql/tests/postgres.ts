import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as Dialect from "../src/Dialect.ts";
import * as SqlUnitOfWork from "../src/SqlUnitOfWork.ts";
import * as Tables from "../src/Tables.ts";
import * as Testing from "../src/Testing.ts";
import * as TestingPostgres from "../src/TestingPostgres.ts";
import type { Suite } from "./suite.ts";

/**
 * Opt-in: the scratch database named by EFFECT_BIZ_PG_URL when it is
 * set; otherwise the in-memory SQLite one, on which every case skips itself.
 * Built once per suite, so the cases share the tables: each writes under
 * tenants of its own.
 */
const database: Layer.Layer<
  SqlClient.SqlClient | Dialect.Dialect,
  Config.ConfigError | SqlError.SqlError | Dialect.UnsupportedDialect
> = Layer.unwrap(
  Effect.map(
    Config.option(Config.Redacted(TestingPostgres.urlVariable)),
    (
      url,
    ): Layer.Layer<
      SqlClient.SqlClient | Dialect.Dialect,
      Config.ConfigError | SqlError.SqlError | Dialect.UnsupportedDialect
    > => (Option.isSome(url) ? TestingPostgres.layerPostgres : Testing.layerSqlite),
  ),
);

/** The database, with its unit of work. */
export const services = SqlUnitOfWork.layer().pipe(Layer.provideMerge(database));

/** Skips a case when no Postgres database is named. */
export const guard: Suite["guard"] = (ctx) =>
  Effect.flatMap(Dialect.current, (dialect) =>
    dialect.name === "postgres"
      ? Effect.void
      : Effect.sync(() => ctx.skip(`${TestingPostgres.urlVariable} is not set`)),
  );

/**
 * The database with tables in a new schema, dropped when the layer's scope
 * closes: build it per test, and each case has tables of its own.
 */
export const freshServices = Layer.unwrap(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { name } = yield* Dialect.current;
    if (name !== "postgres") {
      return Layer.empty;
    }
    const schema = `test_${Math.abs(yield* Random.nextInt).toString(36)}`;
    yield* Effect.acquireRelease(sql`CREATE SCHEMA ${sql(schema)}`, () =>
      Effect.orDie(sql`DROP SCHEMA ${sql(schema)} CASCADE`),
    );
    return Tables.layer({ schema });
  }),
).pipe(Layer.provideMerge(services));
