import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as CatalogueSql from "@thomasfosterau/effect-biz/catalogue/Sql";
import * as PartySql from "@thomasfosterau/effect-biz/party/Sql";
import * as SalesSql from "@thomasfosterau/effect-biz/sales/Sql";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as WorkflowSql from "@thomasfosterau/effect-biz/workflow/Sql";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Inventory from "../../src/inventory/Inventory.ts";
import * as Purchasing from "../../src/purchasing/Purchasing.ts";
import { documentsSuite } from "./documentsSuite.ts";
import { ledgerSuite } from "./ledgerSuite.ts";
import { lotsSuite } from "./lotsSuite.ts";
import { reservationsSuite } from "./reservationsSuite.ts";
import { replenishmentSuite } from "./replenishmentSuite.ts";
import { shipmentsSuite } from "./shipmentsSuite.ts";
import { stockSuite } from "./stockSuite.ts";
import { valuationsSuite } from "./valuationsSuite.ts";
import { warehousesSuite } from "./warehousesSuite.ts";
import type { Storage } from "./suites.ts";

/** A database with its unit of work. */
type Services =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | UnitOfWork.UnitOfWork
  | SqlUnitOfWork.Committer;

const modules = [
  Foundation.module,
  PartySql.module,
  CatalogueSql.module,
  SalesSql.module,
  WorkflowSql.module,
  Purchasing.module,
  Inventory.module,
];

export { batch, sqlite } from "../purchasing/sql.ts";

/** Everything that inventory reads and writes in tables of the database, created as a host creates them. */
export const storesIn = <E>(
  database: Layer.Layer<Services, E>,
  more: Parameters<typeof Migrator.run>[0] = [],
) =>
  Layer.mergeAll(
    WorkflowSql.layer,
    SalesSql.layer,
    CatalogueSql.layer,
    PartySql.layer,
    SqlNumberSequences.layer,
    SqlOutbox.layer(),
  ).pipe(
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
  valuationsSuite(storage);
  documentsSuite(storage);
  shipmentsSuite(storage);
  replenishmentSuite(storage);
};
