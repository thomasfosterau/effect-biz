import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
import * as PartySql from "@thomasfosterau/effect-biz/party/Sql";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import * as CatalogueSql from "../../src/catalogue/Sql.ts";
import { pricingSuite } from "./pricingSuite.ts";
import { productsSuite } from "./productsSuite.ts";
import type { Storage } from "./suites.ts";
import { suppliesSuite } from "./suppliesSuite.ts";

/** A database with its unit of work. */
type Services =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | UnitOfWork.UnitOfWork
  | SqlUnitOfWork.Committer;

/** The catalogue and its parties in tables of the database, created as a host creates them. */
export const storesIn = <E>(database: Layer.Layer<Services, E>) =>
  Layer.mergeAll(CatalogueSql.layer, PartySql.layer, SqlOutbox.layer()).pipe(
    Layer.provideMerge(
      Layer.effectDiscard(
        Effect.orDie(Migrator.run([Foundation.module, PartySql.module, CatalogueSql.module])),
      ),
    ),
    Layer.provideMerge(database),
  );

/** SQLite in process. */
export const sqlite = SqlUnitOfWork.layer().pipe(Layer.provideMerge(Testing.layerSqlite));

/** D1's batch commit, on SQLite. */
export const batch = SqlUnitOfWork.layerBatch().pipe(
  Layer.provideMerge(Testing.layerBatch),
  Layer.provideMerge(Testing.layerSqlite),
);

/** Every suite of the module, over one storage. */
export const everySuite = <E>(storage: Storage<E>): void => {
  productsSuite(storage);
  suppliesSuite(storage);
  pricingSuite(storage);
};
