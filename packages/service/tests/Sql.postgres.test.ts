import * as Dialect from "@thomasfosterau/effect-biz-sql/Dialect";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-sql/Testing";
import * as TestingPostgres from "@thomasfosterau/effect-biz-sql/TestingPostgres";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { repositorySuite } from "./repositorySuite.ts";
import { storesIn } from "./sql.ts";
import { ticketsSuite } from "./ticketsSuite.ts";

const url = Config.option(Config.Redacted(TestingPostgres.urlVariable));

type Connected = Layer.Layer<
  SqlClient.SqlClient | Dialect.Dialect,
  Config.ConfigError | SqlError.SqlError | Dialect.UnsupportedDialect
>;

/** The database named by EFFECT_BIZ_PG_URL; without it, SQLite, on which every case skips itself. */
const database = SqlUnitOfWork.layer().pipe(
  Layer.provideMerge(TestingPostgres.layerSchema),
  Layer.provideMerge(
    Layer.unwrap(
      Effect.map(url, (given): Connected =>
        Option.isSome(given) ? TestingPostgres.layerPostgres : Testing.layerSqlite,
      ),
    ),
  ),
);

const postgres = {
  name: "on Postgres",
  stores: storesIn(database),
  guard: (ctx: { readonly skip: (note?: string) => void }) =>
    Effect.flatMap(Effect.orDie(url), (given) =>
      Option.isSome(given)
        ? Effect.void
        : Effect.sync(() => ctx.skip(`${TestingPostgres.urlVariable} is not set`)),
    ),
};

ticketsSuite(postgres);
repositorySuite(postgres);
