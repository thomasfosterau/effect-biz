import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import * as WorkCentre from "@thomasfosterau/effect-biz/manufacturing/WorkCentre";
import * as WorkCentres from "@thomasfosterau/effect-biz/manufacturing/WorkCentres";
import * as PartySql from "@thomasfosterau/effect-biz/party/Sql";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { day, decimal, money } from "../../../core/tests/catalogue/fixtures.ts";
import { newProduct } from "../catalogue/fixtures.ts";
import * as Catalogue from "../../src/catalogue/Catalogue.ts";
import { inCompanyWith } from "../sales/fixtures.ts";
import * as Manufacturing from "../../src/manufacturing/Manufacturing.ts";
import type { Database } from "../databases.ts";

/** An extension of the host's. */
export const Drawing = Extension.make({
  entity: BillOfMaterials.ENTITY,
  namespace: "acme.drawing",
  schema: Schema.Struct({ sheet: Schema.String }),
});

/** What the host keeps of a work centre. */
export const Capability = Extension.make({
  entity: WorkCentre.ENTITY,
  namespace: "acme.capability",
  schema: Schema.Struct({ widestCut: Schema.Int }),
});

/** What the catalogue says of the cost of what is not made: 10 for one of anything. */
export const tenEach = Layer.succeed(
  ProductCosts.ProductCosts,
  ProductCosts.ProductCosts.of({
    costs: ({ variantIds, currency }) =>
      Effect.succeed(
        HashMap.fromIterable(Array.map(variantIds, (id) => [id, money("10", currency)] as const)),
      ),
  }),
);

/** What the host says of the days that Australia works: New South Wales has a holiday of its own. */
export const calendars = Localisation.layer([
  {
    holidayCalendars: [
      {
        country: Country.CountryCode.make("AU"),
        holidays: (_, subdivision) =>
          Option.contains(subdivision, "NSW")
            ? [{ date: day("1970-01-02"), name: "A day off" }]
            : [],
      },
    ],
  },
]);

/** Manufacturing with everything beneath it, kept in a database, for somebody who may do all of it. */
export const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  Manufacturing.layer.pipe(
    Layer.provideMerge(Catalogue.layer({ rounding: "half-from-zero" })),
    Layer.provide([InventoryUsage.layerNone, ExchangeRate.layer([]), tenEach]),
    Layer.provideMerge(
      Layer.mergeAll(Authorization.layerPermissive, EventRecorder.layer, SqlNumberSequences.layer),
    ),
    Layer.provideMerge(Layer.mergeAll(SqlCompanies.layer, PartySql.layer, SqlOutbox.layer())),
    Layer.provideMerge(
      Layer.effectDiscard(
        Effect.orDie(
          Migrator.run([
            Foundation.module,
            PartySql.module,
            Catalogue.module,
            Manufacturing.module,
          ]),
        ),
      ),
    ),
    Layer.provideMerge(database),
    Layer.provideMerge(Layer.merge(Id.layerSequential, calendars)),
    Layer.provideMerge(Extension.layer([Drawing, Capability])),
  );

/** Runs a case as Ana, for a new company. */
export const inCompany = inCompanyWith([]);

/** Adds something the business makes, and gives its variant. */
export const newMade = (name: string, input: Partial<Product.CreateInput> = {}) =>
  Effect.map(newProduct(name, { isManufacturable: true, ...input }), ({ variantId }) => variantId);

/** Adds a work centre that works eight hours a day, and gives its id. */
export const newCentre = (code: string, input: Partial<WorkCentre.CreateInput> = {}) =>
  Effect.map(
    WorkCentres.WorkCentres.use((centres) =>
      centres.create({ code, name: code, hoursPerDay: decimal("8"), ...input }),
    ),
    ({ id }) => id,
  );
