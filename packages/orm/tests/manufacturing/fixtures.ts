import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as CatalogueSql from "@thomasfosterau/effect-biz/catalogue/Sql";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { newProduct } from "../../../core/tests/catalogue/fixtures.ts";
import { inCompanyWith } from "../../../core/tests/sales/fixtures.ts";
import * as Manufacturing from "../../src/manufacturing/Manufacturing.ts";
import type { Database } from "../databases.ts";

/** An extension of the host's. */
export const Drawing = Extension.make({
  entity: BillOfMaterials.ENTITY,
  namespace: "acme.drawing",
  schema: Schema.Struct({ sheet: Schema.String }),
});

/** Manufacturing with everything beneath it, kept in a database, for somebody who may do all of it. */
export const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  Manufacturing.layer.pipe(
    Layer.provideMerge(Products.layer),
    Layer.provide(InventoryUsage.layerNone),
    Layer.provideMerge(
      Layer.mergeAll(
        Authorization.layerPermissive,
        EventRecorder.layer,
        CatalogueSql.layer,
        SqlNumberSequences.layer,
      ),
    ),
    Layer.provideMerge(Layer.merge(SqlCompanies.layer, SqlOutbox.layer())),
    Layer.provideMerge(
      Layer.effectDiscard(
        Effect.orDie(Migrator.run([Foundation.module, CatalogueSql.module, Manufacturing.module])),
      ),
    ),
    Layer.provideMerge(database),
    Layer.provideMerge(Id.layerSequential),
    Layer.provideMerge(Extension.layer([Drawing])),
  );

/** Runs a case as Ana, for a new company. */
export const inCompany = inCompanyWith([]);

/** Adds something the business makes, and gives its variant. */
export const newMade = (name: string, input: Partial<Product.CreateInput> = {}) =>
  Effect.map(newProduct(name, { isManufacturable: true, ...input }), ({ variantId }) => variantId);
