import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as Dialect from "../src/Dialect.ts";
import * as SqlUnitOfWork from "../src/SqlUnitOfWork.ts";
import * as Testing from "../src/Testing.ts";
import * as TestingPostgres from "../src/TestingPostgres.ts";
import { type Suite, suites } from "./suite.ts";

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

const services = SqlUnitOfWork.layer().pipe(Layer.provideMerge(database));

const guard: Suite["guard"] = (ctx) =>
  Effect.flatMap(Dialect.current, (dialect) =>
    dialect.name === "postgres"
      ? Effect.void
      : Effect.sync(() => ctx.skip(`${TestingPostgres.urlVariable} is not set`)),
  );

suites({ name: "Postgres", database: services, buildPerTest: false, guard });

layer(services)("an outage on Postgres", (it) => {
  it.effect("a session the server ends mid-commit is Unavailable", (ctx) =>
    Effect.gen(function* () {
      yield* guard(ctx);
      const sql = yield* SqlClient.SqlClient;
      const committer = yield* SqlUnitOfWork.Committer;
      const failure = yield* Effect.flip(
        committer.commit([
          SqlUnitOfWork.unguarded(sql`SELECT pg_terminate_backend(pg_backend_pid())`),
          SqlUnitOfWork.unguarded(sql`SELECT 1`),
        ]),
      );
      expect(failure).toEqual(new BizError.Unavailable({ service: "Database" }));
    }),
  );
});
