import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Dialect from "../../src/sql/Dialect.ts";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as SqlCompanies from "../../src/sql/SqlCompanies.ts";
import * as SqlNumberSequences from "../../src/sql/SqlNumberSequences.ts";
import * as SqlOutbox from "../../src/sql/SqlOutbox.ts";
import type * as SqlUnitOfWork from "../../src/sql/SqlUnitOfWork.ts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Catalogue from "../../src/catalogue/Catalogue.ts";
import * as Inventory from "../../src/inventory/Inventory.ts";
import * as Purchasing from "../../src/purchasing/Purchasing.ts";
import * as Sales from "../../src/sales/Sales.ts";
import * as Workflow from "../../src/workflow/Workflow.ts";
import { documentsSuite } from "./documentsSuite.ts";
import { ledgerSuite } from "./ledgerSuite.ts";
import { openingSuite } from "./openingSuite.ts";
import { lotsSuite } from "./lotsSuite.ts";
import { reservationsSuite } from "./reservationsSuite.ts";
import { replenishmentSuite } from "./replenishmentSuite.ts";
import { shipmentsSuite } from "./shipmentsSuite.ts";
import { stockSuite } from "./stockSuite.ts";
import { valuationsSuite } from "./valuationsSuite.ts";
import { warehousesSuite } from "./warehousesSuite.ts";
import type { Storage } from "./suites.ts";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";

/** A database with its unit of work. */
type Services =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | UnitOfWork.UnitOfWork
  | SqlUnitOfWork.Committer;

const modules = [
  Foundation.module,
  PartyDirectory.module,
  Catalogue.module,
  Sales.module,
  Workflow.module,
  Purchasing.module,
  Inventory.module,
];

/** Everything that inventory reads and writes in tables of the database, created as a host creates them. */
export const storesIn = <E>(
  database: Layer.Layer<Services, E>,
  more: Parameters<typeof Migrator.run>[0] = [],
) =>
  Layer.mergeAll(SqlNumberSequences.layer, SqlOutbox.layer()).pipe(
    Layer.provideMerge(SqlCompanies.layer),
    Layer.provideMerge(Layer.effectDiscard(Effect.orDie(Migrator.run([...modules, ...more])))),
    Layer.provideMerge(database),
  );

/** Every suite of the module, over one storage. */
export const everySuite = <E>(storage: Storage<E>): void => {
  warehousesSuite(storage);
  stockSuite(storage);
  ledgerSuite(storage);
  reservationsSuite(storage);
  lotsSuite(storage);
  openingSuite(storage);
  valuationsSuite(storage);
  documentsSuite(storage);
  shipmentsSuite(storage);
  replenishmentSuite(storage);
};
