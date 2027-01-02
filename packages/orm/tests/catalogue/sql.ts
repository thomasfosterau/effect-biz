import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as PartySql from "@thomasfosterau/effect-biz/party/Sql";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Catalogue from "../../src/catalogue/Catalogue.ts";
import type { Database } from "../databases.ts";
import { pricingSuite } from "./pricingSuite.ts";
import { productsSuite } from "./productsSuite.ts";
import type { Storage } from "./suites.ts";
import { suppliesSuite } from "./suppliesSuite.ts";

/** The catalogue and its parties in tables of the database, created as a host creates them. */
export const storesIn = <E>(database: Layer.Layer<Database, E>) =>
  Layer.merge(PartySql.layer, SqlOutbox.layer()).pipe(
    Layer.provideMerge(
      Layer.effectDiscard(
        Effect.orDie(Migrator.run([Foundation.module, PartySql.module, Catalogue.module])),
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
