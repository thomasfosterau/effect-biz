import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as SqlCompanies from "../../src/sql/SqlCompanies.ts";
import * as SqlOutbox from "../../src/sql/SqlOutbox.ts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Catalogue from "../../src/catalogue/Catalogue.ts";
import type { Database } from "../databases.ts";
import { pricingSuite } from "./pricingSuite.ts";
import { productsSuite } from "./productsSuite.ts";
import type { Storage } from "./suites.ts";
import { suppliesSuite } from "./suppliesSuite.ts";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";

/** The catalogue and its parties in tables of the database, created as a host creates them. */
export const storesIn = <E>(database: Layer.Layer<Database, E>) =>
  Layer.merge(SqlOutbox.layer(), SqlCompanies.layer).pipe(
    Layer.provideMerge(
      Layer.effectDiscard(
        Effect.orDie(Migrator.run([Foundation.module, PartyDirectory.module, Catalogue.module])),
      ),
    ),
    Layer.provideMerge(database),
  );

/** Every suite of the module, over one storage. */
export const everySuite = <E>(storage: Storage<E>): void => {
  productsSuite(storage);
  suppliesSuite(storage);
  pricingSuite(storage);
};
