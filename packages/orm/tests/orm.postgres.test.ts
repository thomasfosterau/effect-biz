import * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
import * as TestingPostgres from "@thomasfosterau/effect-biz/sql/TestingPostgres";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { suites } from "./suite.ts";

type Connected = Layer.Layer<
  SqlClient.SqlClient | Dialect.Dialect,
  Config.ConfigError | SqlError.SqlError | Dialect.UnsupportedDialect
>;

/** Opt-in: the scratch database EFFECT_BIZ_PG_URL names, or an in-memory SQLite one on which every case skips itself. */
const connected: Connected = Layer.unwrap(
  Effect.map(Config.option(Config.Redacted(TestingPostgres.urlVariable)), (url): Connected =>
    Option.isSome(url) ? TestingPostgres.layerPostgres : Testing.layerSqlite,
  ),
);

suites({
  name: "Postgres",
  // Each case has a schema of its own, so the tables are in a named one.
  database: TestingPostgres.layerSchema.pipe(
    Layer.provideMerge(SqlUnitOfWork.layer().pipe(Layer.provideMerge(connected))),
  ),
  guard: (ctx) =>
    Effect.flatMap(Dialect.current, ({ name }) =>
      name === "postgres"
        ? Effect.void
        : Effect.sync(() => ctx.skip(`${TestingPostgres.urlVariable} is not set`)),
    ),
});
