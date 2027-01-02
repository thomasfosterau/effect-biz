import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import * as AccountMappings from "../../src/ledger/AccountMappings.ts";
import * as Ledger from "../../src/ledger/Ledger.ts";
import { accountsSuite } from "./accountsSuite.ts";
import { balancesSuite } from "./balancesSuite.ts";
import { contractSuite } from "./contractSuite.ts";
import { journalsSuite } from "./journalsSuite.ts";
import { mappingsSuite } from "./mappingsSuite.ts";
import { statementsSuite } from "./statementsSuite.ts";
import { periodsSuite } from "./periodsSuite.ts";
import type { Storage } from "./suites.ts";

/** A database with its unit of work. */
type Services =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | UnitOfWork.UnitOfWork
  | SqlUnitOfWork.Committer;

/** Everything that the ledger reads and writes in tables of the database. */
export const storesIn = <E>(database: Layer.Layer<Services, E>) =>
  Layer.merge(SqlNumberSequences.layer, SqlOutbox.layer()).pipe(
    Layer.provideMerge(SqlCompanies.layer),
    Layer.provideMerge(
      Layer.effectDiscard(
        Effect.orDie(Migrator.run([Foundation.module, Ledger.module, AccountMappings.module])),
      ),
    ),
    Layer.provideMerge(database),
  );

/** Every suite of the module, over one storage. */
export const everySuite = <E>(storage: Storage<E>): void => {
  contractSuite(storage);
  accountsSuite(storage);
  journalsSuite(storage);
  balancesSuite(storage);
  periodsSuite(storage);
  mappingsSuite(storage);
  statementsSuite(storage);
};
