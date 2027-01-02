import { describe } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Tables from "@thomasfosterau/effect-biz-orm/sql/Tables";
import * as TestingPostgres from "@thomasfosterau/effect-biz-orm/sql/TestingPostgres";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { flows, host } from "./suite.ts";

/** Drops the workflow engine's tables, which are beside the suite's schema and not in it. */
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

/** The database EFFECT_BIZ_PG_URL names, in a schema of the suite's own. */
const postgres = cleaned.pipe(
  Layer.provideMerge(TestingPostgres.layerSchema),
  Layer.provideMerge(TestingPostgres.layerPostgres),
);

describe("the host on Postgres", () => {
  layer(host.pipe(Layer.provide(postgres)), { excludeTestServices: true })((it) => {
    flows(it);
  });
});
