import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import * as ConfigurableProducts from "@thomasfosterau/effect-biz/configurator/ConfigurableProducts";
import * as Configurator from "@thomasfosterau/effect-biz/configurator/Configurator";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import * as Routings from "@thomasfosterau/effect-biz/manufacturing/Routings";
import * as WorkCentres from "@thomasfosterau/effect-biz/manufacturing/WorkCentres";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AUD, decimal, money, unit } from "../../../core/tests/catalogue/fixtures.ts";
import { desk } from "../../../core/tests/configurator/fixtures.ts";
import * as Catalogue from "../../src/catalogue/Catalogue.ts";
import * as Provider from "../../src/configurator/Configurator.ts";
import * as LookUp from "../../src/LookUp.ts";
import * as Manufacturing from "../../src/manufacturing/Manufacturing.ts";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as SqlCompanies from "../../src/sql/SqlCompanies.ts";
import * as SqlNumberSequences from "../../src/sql/SqlNumberSequences.ts";
import * as SqlOutbox from "../../src/sql/SqlOutbox.ts";
import { newProduct } from "../catalogue/fixtures.ts";
import type { Database } from "../databases.ts";
import { calendars, newCentre, tenEach } from "../manufacturing/fixtures.ts";

const { eq, isType } = Auth.Policy;
const user = (id: string) => eq(Auth.Entity.ref("User", id));

const catalogues = [
  Products.actions,
  Units.actions,
  PriceLists.actions,
  PriceListItems.actions,
  Pricing.actions,
  BillsOfMaterials.actions,
  Routings.actions,
  WorkCentres.actions,
  ConfigurableProducts.actions,
  Configurator.actions,
];

/** Ana does everything; Kim configures and asks for prices, and nothing else. */
const people = [
  Auth.Policy.permit({ id: "ana", principal: user("ana") }),
  Auth.Policy.permit({
    id: "kim-configures",
    principal: user("kim"),
    resource: isType(Configurator.actions.entityType),
  }),
  Auth.Policy.permit({
    id: "kim-quotes",
    principal: user("kim"),
    resource: isType(Pricing.actions.entityType),
  }),
];

/** The configurator with the catalogue and manufacturing beneath it, kept in a database. */
export const servicesOn = <E>(
  database: Layer.Layer<Database, E>,
  policies: ReadonlyArray<Auth.Policy.DeclarativePolicy> = LookUp.policies([
    Provider.lookUp,
    Manufacturing.lookUp,
  ]),
) =>
  Provider.layer.pipe(
    Layer.provideMerge(Manufacturing.layer),
    Layer.provideMerge(
      Catalogue.layer({ rounding: "half-from-zero" }).pipe(
        Layer.provide(Provider.layerConfiguredPrices),
      ),
    ),
    Layer.provideMerge(PartyDirectory.layer),
    Layer.provide([InventoryUsage.layerNone, ExchangeRate.layer([]), tenEach, calendars]),
    Layer.provideMerge(
      Layer.mergeAll(
        EventRecorder.layer,
        SqlNumberSequences.layer,
        Layer.orDie(
          Auth.Authorizer.Authorizer.layer({
            policies: [...people, ...policies],
            model: Authorization.model({ principals: ["User", "System"], catalogues }),
          }),
        ),
      ),
    ),
    Layer.provideMerge(Layer.merge(SqlCompanies.layer, SqlOutbox.layer())),
    Layer.provide(
      Layer.effectDiscard(
        Effect.orDie(
          Migrator.run([
            Foundation.module,
            PartyDirectory.module,
            Catalogue.module,
            Manufacturing.module,
            Provider.module,
          ]),
        ),
      ),
    ),
    Layer.provideMerge(database),
    Layer.provideMerge(Layer.merge(Id.layerSequential, Extension.layer([]))),
  );

/** What a desk is made of, and a desk that costs 300 before its options: the product, not yet configurable. */
export const newParts = Effect.fnUntraced(function* () {
  const perMetre = { baseUnit: unit("MTK") };
  const oak = yield* newProduct("Oak panel", perMetre);
  const glass = yield* newProduct("Glass", perMetre);
  const leg = yield* newProduct("Leg");
  const drawer = yield* newProduct("Drawer");
  const { id: productId, variantId } = yield* newProduct("Desk", { isManufacturable: true });
  const list = yield* PriceLists.PriceLists.use((lists) =>
    lists.create({ name: "Retail", currency: AUD, isTaxInclusive: false }),
  );
  yield* PriceListItems.PriceListItems.use((items) =>
    items.create({
      priceListId: list.id,
      targetKind: "product",
      targetId: productId,
      unit: unit("EA"),
      breaks: [{ from: decimal("0"), pricing: { _tag: "Fixed", price: money("300") } }],
    }),
  );
  const parts = {
    oak: oak.variantId,
    glass: glass.variantId,
    leg: leg.variantId,
    drawer: drawer.variantId,
    centre: yield* newCentre("SHOP"),
  };

  return { productId, variantId, parts };
});

/** A desk that is configured as the model in core's fixtures says. */
export const newDesk = Effect.fnUntraced(function* () {
  const { parts, ...rest } = yield* newParts();
  const model = yield* ConfigurableProducts.ConfigurableProducts.use((products) =>
    products.create({ productId: rest.productId, ...desk(parts) }),
  );

  return { ...rest, parts, model };
});
