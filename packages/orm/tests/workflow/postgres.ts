import * as Tables from "@thomasfosterau/effect-biz/sql/Tables";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Databases from "../databases.ts";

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

/** Postgres, in a schema of the case's own, less the engine's tables once it ends. */
export const postgres = cleaned.pipe(Layer.provideMerge(Layer.orDie(Databases.postgres.database)));

/** Skips a case that has no Postgres to run on. */
export const { guard } = Databases.postgres;
