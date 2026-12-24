import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { suites } from "./suite.ts";

suites({
  name: "SQLite",
  database: SqlUnitOfWork.layer().pipe(Layer.provideMerge(Testing.layerSqlite)),
  guard: () => Effect.void,
});

// D1 has no in-process database, and its SQL is SQLite's.
suites({
  name: "D1's batch commit, on SQLite",
  database: SqlUnitOfWork.layerBatch().pipe(
    Layer.provideMerge(Testing.layerBatch),
    Layer.provideMerge(Testing.layerSqlite),
  ),
  guard: () => Effect.void,
});
