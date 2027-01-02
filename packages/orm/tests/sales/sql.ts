import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as SqlCompanies from "../../src/sql/SqlCompanies.ts";
import * as SqlNumberSequences from "../../src/sql/SqlNumberSequences.ts";
import * as SqlOutbox from "../../src/sql/SqlOutbox.ts";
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
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";

const modules = [Foundation.module, PartyDirectory.module, Catalogue.module, Sales.module];

/** Everything that sales reads and writes in tables of the database, created as a host creates them. */
export const storesIn = <E>(
  database: Layer.Layer<Database, E>,
  more: Parameters<typeof Migrator.run>[0] = [],
) =>
  Layer.mergeAll(SqlNumberSequences.layer, SqlOutbox.layer()).pipe(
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
