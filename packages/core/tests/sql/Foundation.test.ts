import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlUnitOfWork from "../../src/sql/SqlUnitOfWork.ts";
import * as Testing from "../../src/sql/Testing.ts";
import { foundationSuite } from "./foundationSuite.ts";

foundationSuite({
  name: "SQLite",
  database: SqlUnitOfWork.layer().pipe(Layer.provideMerge(Testing.layerSqlite)),
  guard: () => Effect.void,
});

foundationSuite({
  name: "D1's batch commit, on SQLite",
  database: SqlUnitOfWork.layerBatch().pipe(
    Layer.provideMerge(Testing.layerBatch),
    Layer.provideMerge(Testing.layerSqlite),
  ),
  guard: () => Effect.void,
});
