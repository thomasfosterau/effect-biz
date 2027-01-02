/** What the configurator asks of the catalogue and of manufacturing, as its own system principal. */

import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import type * as Quote from "@thomasfosterau/effect-biz/catalogue/Quote";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import type * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import type * as Routing from "@thomasfosterau/effect-biz/manufacturing/Routing";
import * as Routings from "@thomasfosterau/effect-biz/manufacturing/Routings";
import type * as WorkCentre from "@thomasfosterau/effect-biz/manufacturing/WorkCentre";
import * as WorkCentres from "@thomasfosterau/effect-biz/manufacturing/WorkCentres";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { asSystem } from "../../internal/asSystem.js";
import { configuratorLookUp } from "./lookUp.js";

const as = (service: string) => asSystem(configuratorLookUp.name, service);

/** The calls, by what they are of. */
export const others = Effect.fnUntraced(function* () {
  const products = yield* Products.Products;
  const units = yield* Units.Units;
  const pricing = yield* Pricing.Pricing;
  const bills = yield* BillsOfMaterials.BillsOfMaterials;
  const routings = yield* Routings.Routings;
  const centres = yield* WorkCentres.WorkCentres;
  const ofProducts = as("Products");
  const ofBills = as("BillsOfMaterials");
  const ofRoutings = as("Routings");

  return {
    products: {
      get: (id: Product.ProductId) => ofProducts(products.get(id)),
      /** The products of these variants, archived or not. */
      ofVariants: (variantIds: ReadonlyArray<Product.VariantId>) =>
        Array.isReadonlyArrayNonEmpty(variantIds)
          ? ofProducts(
              everyPage((page) => products.find({ variantIds, archived: "include" }, page)),
            )
          : Effect.succeed([]),
      addConfigured: (id: Product.ProductId, input: Product.ConfiguredInput) =>
        ofProducts(products.addConfigured(id, input)),
    },
    /** Refuses a unit that nothing converts to the product's own. */
    checkUnit: (unit: Quantity.UnitCode, { id, baseUnit }: Product.Product) =>
      unit === baseUnit
        ? Effect.void
        : as("Units")(
            units.convert(new Quantity.Quantity({ amount: Decimal.one, unit }), baseUnit, {
              productId: id,
              rounding: "half-even",
            }),
          ),
    quote: (request: Quote.Request) => as("Pricing")(pricing.quote(request)),
    bills: {
      get: (id: BillOfMaterials.BillOfMaterialsId) => ofBills(bills.get(id)),
      create: (input: BillOfMaterials.CreateInput) => ofBills(bills.create(input)),
      retire: (id: BillOfMaterials.BillOfMaterialsId) => ofBills(bills.retire(id)),
    },
    routings: {
      get: (id: Routing.RoutingId) => ofRoutings(routings.get(id)),
      create: (input: Routing.CreateInput) => ofRoutings(routings.create(input)),
      retire: (id: Routing.RoutingId) => ofRoutings(routings.retire(id)),
    },
    workCentre: (id: WorkCentre.WorkCentreId) => as("WorkCentres")(centres.get(id)),
  };
});
