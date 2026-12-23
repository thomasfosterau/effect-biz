import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Migrator from "../src/Migrator.ts";
import * as SqlUnitOfWork from "../src/SqlUnitOfWork.ts";
import * as Testing from "../src/Testing.ts";
import { migratorSuite } from "./migratorSuite.ts";
import * as Postgres from "./postgres.ts";

const sqlite = SqlUnitOfWork.layer().pipe(Layer.provideMerge(Testing.layerSqlite));

migratorSuite({
  name: "SQLite",
  database: sqlite,
  buildPerTest: true,
  guard: () => Effect.void,
});

migratorSuite({
  name: "D1's batch commit, on SQLite",
  database: SqlUnitOfWork.layerBatch().pipe(
    Layer.provideMerge(Testing.layerBatch),
    Layer.provideMerge(Testing.layerSqlite),
  ),
  buildPerTest: true,
  guard: () => Effect.void,
});

migratorSuite({
  name: "Postgres",
  database: Postgres.services,
  buildPerTest: false,
  guard: Postgres.guard,
});

const module = (name: string, ...dependsOn: ReadonlyArray<string>): Migrator.Module => ({
  name,
  dependsOn,
  migrations: [{ id: "0001", statements: Effect.succeed([]) }],
});

layer(sqlite)("the modules given to the migrator", (it) => {
  it.effect("run each after all it depends on, otherwise in the order given", () =>
    Effect.gen(function* () {
      const steps = yield* Migrator.plan([
        module("d", "b", "c"),
        module("b", "a"),
        module("e"),
        module("c", "a"),
        module("a"),
      ]);
      expect(Arr.map(steps, (step) => step.module)).toEqual(["e", "a", "b", "c", "d"]);
    }),
  );

  it.effect("name the module that is missing, those in a cycle, and a repeated name", () =>
    Effect.gen(function* () {
      expect(yield* Effect.flip(Migrator.run([module("orders", "parties")]))).toEqual(
        new Migrator.MissingModule({ module: "parties", requiredBy: "orders" }),
      );
      expect(
        yield* Effect.flip(Migrator.run([module("a", "b"), module("b", "a"), module("c")])),
      ).toEqual(new Migrator.ModuleCycle({ modules: ["a", "b"] }));
      expect(yield* Effect.flip(Migrator.run([module("a"), module("a")]))).toEqual(
        new Migrator.DuplicateName({ repeated: "a" }),
      );
    }),
  );
});
