import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Dialect from "../../src/sql/Dialect.ts";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as SqlAttachments from "../../src/sql/SqlAttachments.ts";
import * as SqlCompanies from "../../src/sql/SqlCompanies.ts";
import * as SqlNumberSequences from "../../src/sql/SqlNumberSequences.ts";
import * as SqlOutbox from "../../src/sql/SqlOutbox.ts";
import type * as SqlUnitOfWork from "../../src/sql/SqlUnitOfWork.ts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Crm from "../../src/crm/Crm.ts";
import * as Service from "../../src/service/Service.ts";
import * as TicketReports from "../../src/service/TicketReports.ts";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";

/** A database with its unit of work. */
export type Services =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | UnitOfWork.UnitOfWork
  | SqlUnitOfWork.Committer;

/** Tickets, the CRM and what is beneath them in tables of the database, created as a host creates them. */
export const storesIn = <E>(database: Layer.Layer<Services, E>) =>
  Layer.mergeAll(SqlAttachments.layer, SqlNumberSequences.layer).pipe(
    Layer.provideMerge(Layer.mergeAll(SqlOutbox.layer(), SqlCompanies.layer)),
    Layer.provideMerge(
      Layer.effectDiscard(
        Effect.orDie(
          Migrator.run([
            Foundation.module,
            PartyDirectory.module,
            Crm.module,
            Service.module,
            TicketReports.module,
          ]),
        ),
      ),
    ),
    Layer.provideMerge(database),
  );
