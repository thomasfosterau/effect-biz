import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz/sql/SqlCompanies";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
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
