/** Imports beside stock, sales and purchasing, over what those suites use. */
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import * as Attributes from "@thomasfosterau/effect-biz/catalogue/Attributes";
import * as AttributeImporter from "@thomasfosterau/effect-biz/catalogue/AttributeImporter";
import * as Categories from "@thomasfosterau/effect-biz/catalogue/Categories";
import * as CategoryImporter from "@thomasfosterau/effect-biz/catalogue/CategoryImporter";
import * as ProductImporter from "@thomasfosterau/effect-biz/catalogue/ProductImporter";
import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import * as ImportJobs from "@thomasfosterau/effect-biz/imports/ImportJobs";
import * as ImportMappings from "@thomasfosterau/effect-biz/imports/ImportMappings";
import * as ImportReferences from "@thomasfosterau/effect-biz/imports/ImportReferences";
import * as OpeningStockImporter from "@thomasfosterau/effect-biz/inventory/OpeningStockImporter";
import * as WarehouseImporter from "@thomasfosterau/effect-biz/inventory/WarehouseImporter";
import * as PartyImporter from "@thomasfosterau/effect-biz/party/PartyImporter";
import * as PurchaseOrderImporter from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderImporter";
import * as SalesOrderImporter from "@thomasfosterau/effect-biz/sales/SalesOrderImporter";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Imports from "../../src/imports/Imports.ts";
import type { Database } from "../databases.ts";
import { servicesOver } from "../inventory/fixtures.ts";
import { storesIn } from "../inventory/sql.ts";
import { checked, imported, problemsOf } from "./fixtures.ts";

export const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  Imports.layer.pipe(
    Layer.provideMerge(
      Importer.layer(
        Effect.all(
          [
            PartyImporter.parties,
            CategoryImporter.categories,
            AttributeImporter.attributes,
            ProductImporter.products,
            ProductImporter.variants,
            WarehouseImporter.warehouses,
            WarehouseImporter.locations,
            OpeningStockImporter.openingStock,
            SalesOrderImporter.orders,
            PurchaseOrderImporter.orders,
          ],
          { concurrency: 1 },
        ),
      ),
    ),
    Layer.provideMerge(BlobStore.layerMemory),
    Layer.provideMerge(
      servicesOver(storesIn(database, [Imports.module]), undefined, [
        Attributes.actions,
        Categories.actions,
        ImportJobs.actions,
        ImportMappings.actions,
        ImportReferences.actions,
      ]),
    ),
  );

/** Brings a file in, and says what came of its rows. */
export const run = (name: string, ...lines: ReadonlyArray<string>) =>
  Effect.map(imported(lines.join("\n"), { importer: name }), ({ counts }) => counts);

/** What a dry run of a file finds wrong. */
export const wrong = (name: string, ...lines: ReadonlyArray<string>) =>
  Effect.flatMap(checked(lines.join("\n"), { importer: name }), ({ id }) => problemsOf(id));

/** Brings in mugs, plates in lots, two warehouses, and a bin in one of them. */
export const moved = Effect.fnUntraced(function* () {
  yield* run(
    ProductImporter.NAME,
    "id,name,sku,packs,tracking",
    "mug,Mug,MUG,XBX=12,",
    "plate,Plate,PLATE,,lot",
  );
  yield* run(ProductImporter.VARIANTS, "id,product", "MUG,mug", "PLATE,plate");
  yield* run(WarehouseImporter.NAME, "code,name", "SYD,Sydney", "PER,Perth");
  yield* run(
    WarehouseImporter.LOCATIONS,
    "id,warehouse,parent,code,isStorable",
    "syd-a-1,SYD,syd-a,A-1,",
    "syd-a,SYD,,A,no",
  );
});
