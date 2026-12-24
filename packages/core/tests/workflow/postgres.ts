import * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Tables from "@thomasfosterau/effect-biz/sql/Tables";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
import * as TestingPostgres from "@thomasfosterau/effect-biz/sql/TestingPostgres";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

/** Opt-in: the database EFFECT_BIZ_PG_URL names, else SQLite, on which every case skips itself. */
const database = Layer.unwrap(
  Effect.map(
    Config.option(Config.Redacted(TestingPostgres.urlVariable)),
    (url): Layer.Layer<SqlClient.SqlClient | Dialect.Dialect> =>
      Option.isSome(url)
        ? Layer.orDie(TestingPostgres.layerPostgres)
        : Layer.orDie(Testing.layerSqlite),
  ),
);

/** Drops the engine's tables, which are beside the case's schema and not in it. */
const cleaned = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { schema } = yield* Tables.Current;
    if (Option.isNone(schema)) return;
    const prefix = `${schema.value}_%`;
    yield* Effect.addFinalizer(() =>
      sql<{
        name: string;
      }>`SELECT tablename AS name FROM pg_tables WHERE tablename LIKE ${prefix}`.pipe(
        Effect.flatMap(
          Effect.forEach(({ name }) => sql`DROP TABLE ${sql(name)}`, { concurrency: 1 }),
        ),
        Effect.orDie,
      ),
    );
  }),
);

/** The database with its unit of work, in a schema of the case's own. */
export const postgres = cleaned.pipe(
  Layer.provideMerge(TestingPostgres.layerSchema),
  Layer.provideMerge(SqlUnitOfWork.layer().pipe(Layer.provideMerge(database))),
);

/** Skips a case that has no Postgres to run on. */
export const guard = (context: { readonly skip: (note?: string) => void }) =>
  Effect.flatMap(Dialect.current, ({ name }) =>
    name === "postgres"
      ? Effect.void
      : Effect.sync(() => context.skip(`${TestingPostgres.urlVariable} is not set`)),
  );
