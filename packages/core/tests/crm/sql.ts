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
import * as CrmSql from "../../src/crm/Sql.ts";
import { activitiesSuite } from "./activitiesSuite.ts";
import { consentsSuite } from "./consentsSuite.ts";
import { leadsSuite } from "./leadsSuite.ts";
import { opportunitiesSuite } from "./opportunitiesSuite.ts";
import { segmentsSuite } from "./segmentsSuite.ts";
import type { Storage } from "./suites.ts";

/** A database with its unit of work. */
type Services =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | UnitOfWork.UnitOfWork
  | SqlUnitOfWork.Committer;

/** The CRM and its parties in tables of the database, created as a host creates them. */
export const storesIn = <E>(database: Layer.Layer<Services, E>) =>
  Layer.mergeAll(CrmSql.layer, PartySql.layer, SqlOutbox.layer()).pipe(
    Layer.provideMerge(
      Layer.effectDiscard(
        Effect.orDie(Migrator.run([Foundation.module, PartySql.module, CrmSql.module])),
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
  leadsSuite(storage);
  consentsSuite(storage);
  segmentsSuite(storage);
  activitiesSuite(storage);
  opportunitiesSuite(storage);
};
