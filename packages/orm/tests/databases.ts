import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Dialect from "../src/sql/Dialect.ts";
import * as SqlUnitOfWork from "../src/sql/SqlUnitOfWork.ts";
import * as Testing from "../src/sql/Testing.ts";
import * as TestingPostgres from "../src/sql/TestingPostgres.ts";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { secured } from "./rowSecurity.ts";
import { layerGuard } from "./tenancy.ts";

/** A database with its unit of work. */
export type Database =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | UnitOfWork.UnitOfWork
  | SqlUnitOfWork.Committer;

/** Skips a case when the database it needs is not there. */
type Guard = (ctx: { readonly skip: (note?: string) => void }) => Effect.Effect<void>;

/** A database that a suite runs on. */
export interface On<E> {
  readonly name: string;
  readonly database: Layer.Layer<Database, E>;
  readonly guard: Guard;
}

const always: Guard = () => Effect.void;

/** A database that fails a case whose SQL could reach another tenant's rows (`tenancy.ts`). */
const on = <E>(given: On<E>): On<E> => ({
  ...given,
  database: Layer.provideMerge(given.database, layerGuard),
});

/** SQLite in process. */
export const sqlite = on({
  name: "on SQLite",
  database: SqlUnitOfWork.layer().pipe(Layer.provideMerge(Testing.layerSqlite)),
  guard: always,
});

/** D1's batch commit, on SQLite. */
export const batch = on({
  name: "on D1's batch commit",
  database: SqlUnitOfWork.layerBatch().pipe(
    Layer.provideMerge(Testing.layerBatch),
    Layer.provideMerge(Testing.layerSqlite),
  ),
  guard: always,
});

const url = Config.option(Config.Redacted(TestingPostgres.urlVariable));

type Connected = Layer.Layer<
  SqlClient.SqlClient | Dialect.Dialect,
  Config.ConfigError | SqlError.SqlError | Dialect.UnsupportedDialect
>;

const rowSecurity = Config.withDefault(Config.Boolean("EFFECT_BIZ_PG_ROW_SECURITY"), false);

/** The database named by EFFECT_BIZ_PG_URL; without it, SQLite, on which every case skips itself. */
export const postgres = on({
  name: "on Postgres",
  database: Layer.unwrap(
    Effect.map(Effect.all([url, rowSecurity], { concurrency: 1 }), ([given, isSecured]) =>
      Option.isSome(given) && isSecured ? secured(given.value) : SqlUnitOfWork.layer(),
    ),
  ).pipe(
    Layer.provideMerge(TestingPostgres.layerSchema),
    Layer.provideMerge(
      Layer.unwrap(
        Effect.map(url, (given): Connected =>
          Option.isSome(given) ? TestingPostgres.layerPostgres : Testing.layerSqlite,
        ),
      ),
    ),
  ),
  guard: (ctx) =>
    Effect.flatMap(Effect.orDie(url), (given) =>
      Option.isSome(given)
        ? Effect.void
        : Effect.sync(() => ctx.skip(`${TestingPostgres.urlVariable} is not set`)),
    ),
});
