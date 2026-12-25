import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlAttachments from "@thomasfosterau/effect-biz/sql/SqlAttachments";
import * as SqlCompanies from "@thomasfosterau/effect-biz/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import * as PartySql from "@thomasfosterau/effect-biz/party/Sql";
import * as Crm from "../../src/crm/Crm.ts";
import * as Service from "../../src/service/Service.ts";

/** A database with its unit of work. */
export type Services =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | UnitOfWork.UnitOfWork
  | SqlUnitOfWork.Committer;

/** Tickets, the CRM and what is beneath them in tables of the database, created as a host creates them. */
export const storesIn = <E>(database: Layer.Layer<Services, E>) =>
  Layer.mergeAll(PartySql.layer, SqlAttachments.layer, SqlNumberSequences.layer).pipe(
    Layer.provideMerge(Layer.mergeAll(SqlOutbox.layer(), SqlCompanies.layer)),
    Layer.provideMerge(
      Layer.effectDiscard(
        Effect.orDie(
          Migrator.run([Foundation.module, PartySql.module, Crm.module, Service.module]),
        ),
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
