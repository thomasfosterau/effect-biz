import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz/sql/SqlCompanies";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Crm from "../../src/crm/Crm.ts";
import { activitiesSuite } from "./activitiesSuite.ts";
import { consentsSuite } from "./consentsSuite.ts";
import { leadsSuite } from "./leadsSuite.ts";
import { opportunitiesSuite } from "./opportunitiesSuite.ts";
import { segmentsSuite } from "./segmentsSuite.ts";
import type { Storage } from "./suites.ts";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";

/** A database with its unit of work. */
type Services =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | UnitOfWork.UnitOfWork
  | SqlUnitOfWork.Committer;

/** The CRM and its parties in tables of the database, created as a host creates them. */
export const storesIn = <E>(database: Layer.Layer<Services, E>) =>
  Layer.merge(SqlOutbox.layer(), SqlCompanies.layer).pipe(
    Layer.provideMerge(
      Layer.effectDiscard(
        Effect.orDie(Migrator.run([Foundation.module, PartyDirectory.module, Crm.module])),
      ),
    ),
    Layer.provideMerge(database),
  );

/** Every suite of the module, over one storage. */
export const everySuite = <E>(storage: Storage<E>): void => {
  leadsSuite(storage);
  consentsSuite(storage);
  segmentsSuite(storage);
  activitiesSuite(storage);
  opportunitiesSuite(storage);
};
