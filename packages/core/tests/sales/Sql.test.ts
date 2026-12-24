import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
import * as Layer from "effect/Layer";
import { everySuite, storesIn } from "./sql.ts";

/** SQLite in process. */
const sqlite = SqlUnitOfWork.layer().pipe(Layer.provideMerge(Testing.layerSqlite));

/** D1's batch commit, on SQLite. */
const batch = SqlUnitOfWork.layerBatch().pipe(
  Layer.provideMerge(Testing.layerBatch),
  Layer.provideMerge(Testing.layerSqlite),
);

everySuite({ name: "on SQLite", stores: storesIn(sqlite) });
everySuite({ name: "on D1's batch commit", stores: storesIn(batch) });
