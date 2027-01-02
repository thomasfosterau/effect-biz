import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as Dialect from "../../src/sql/Dialect.ts";
import * as SqlUnitOfWork from "../../src/sql/SqlUnitOfWork.ts";
import * as Testing from "../../src/sql/Testing.ts";
import * as TestingPostgres from "../../src/sql/TestingPostgres.ts";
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

/** The database with tables in a new schema: build it per test, and each case has tables of its own. */
export const freshServices = TestingPostgres.layerSchema.pipe(Layer.provideMerge(services));
