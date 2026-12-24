import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Tables from "@thomasfosterau/effect-biz/sql/Tables";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
import { it, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import { describe, expect } from "vite-plus/test";
import * as Engine from "../../src/workflow/Engine.ts";
import * as Suite from "./engineSuite.ts";
import * as Sample from "./sample.ts";
import * as Sql from "./sql.ts";

const memory = Layer.mergeAll(Sample.logLayer, Sample.recorder).pipe(
  Layer.provideMerge(
    Layer.mergeAll(Outbox.layerMemory, Subscriber.layerInboxMemory, UnitOfWork.layerMemory),
  ),
);

const live = { buildPerTest: true, excludeTestServices: true };

layer(memory, live)("in memory", (test) => {
  Suite.cases(test, { engine: WorkflowEngine.layerMemory, guard: () => Effect.void });
});

const sqlite = SqlUnitOfWork.layer().pipe(Layer.provideMerge(Testing.layerSqlite));

layer(Sql.stores.pipe(Layer.provideMerge(sqlite)), live)("on SQLite", (test) => {
  const suite = { engine: Sql.engine, guard: () => Effect.void };
  Suite.cases(test, suite);
  Suite.durableCases(test, suite);
});

describe("Engine", () => {
  it.effect("refuses D1", () =>
    Effect.gen(function* () {
      const d1 = Dialect.layerAs("d1").pipe(Layer.provideMerge(Testing.layerSqlite));
      const error = yield* Effect.flip(Layer.build(Engine.layer().pipe(Layer.provide(d1))));
      expect(error).toEqual(new Engine.UnsupportedDatabase({ dialect: "d1" }));
      expect(error.message).toContain("d1");
    }),
  );

  it.effect("names its tables after the host's prefix and schema", () =>
    Effect.gen(function* () {
      const context = yield* Layer.build(
        Engine.layerMigrations.pipe(
          Layer.provide(Tables.layer({ prefix: "biz_", schema: "erp" })),
          Layer.provideMerge(Testing.layerSqlite),
        ),
      );
      const { sql } = { sql: yield* Effect.provideContext(SqlClient.SqlClient, context) };
      const tables = yield* sql<{ name: string }>`
        SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'erp_biz_workflow%'`;
      expect(tables.map(({ name }) => name)).toContain("erp_biz_workflow_messages");
      expect(tables.map(({ name }) => name)).toContain("erp_biz_workflow_runners");
    }),
  );
});
