import * as PartySql from "@thomasfosterau/effect-biz/party/Sql";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Catalogue from "../../src/catalogue/Catalogue.ts";
import * as Sales from "../../src/sales/Sales.ts";
import type { Database } from "../databases.ts";
import { invoicingSuite } from "./invoicingSuite.ts";
import { ordersSuite } from "./ordersSuite.ts";
import { quotationsSuite } from "./quotationsSuite.ts";
import { followingSuite, returnsSuite } from "./returnsSuite.ts";
import type { Storage } from "./suites.ts";

const modules = [Foundation.module, PartySql.module, Catalogue.module, Sales.module];

/** Everything that sales reads and writes in tables of the database, created as a host creates them. */
export const storesIn = <E>(
  database: Layer.Layer<Database, E>,
  more: Parameters<typeof Migrator.run>[0] = [],
) =>
  Layer.mergeAll(PartySql.layer, SqlNumberSequences.layer, SqlOutbox.layer()).pipe(
    Layer.provideMerge(SqlCompanies.layer),
    Layer.provideMerge(Layer.effectDiscard(Effect.orDie(Migrator.run([...modules, ...more])))),
    Layer.provideMerge(database),
  );

/** Every suite of the module, over one storage. */
export const everySuite = <E>(storage: Storage<E>): void => {
  quotationsSuite(storage);
  ordersSuite(storage);
  invoicingSuite(storage);
  returnsSuite(storage);
  followingSuite(storage);
};
