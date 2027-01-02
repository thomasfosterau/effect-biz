/** What `Forecasts` does, over its store. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Unit from "@thomasfosterau/effect-biz/catalogue/Unit";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as Forecast from "@thomasfosterau/effect-biz/manufacturing/Forecast";
import * as ForecastEvent from "@thomasfosterau/effect-biz/manufacturing/ForecastEvent";
import type * as Forecasts from "@thomasfosterau/effect-biz/manufacturing/Forecasts";
import { Demand, Rules } from "@thomasfosterau/effect-biz/manufacturing/ProviderInternal";
import { lifecycle, lifecycleTools, patched } from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { productsOf, unitsIn } from "../../catalogue/internal/reads.js";
import { productsAs, unitsAs } from "../../catalogue/internal/reading.js";
import { planningLookUp } from "./planLookUp.js";
import { planStores } from "./planStores.js";
import { checkWarehouse } from "./warehouse.js";

const dependencies = Effect.all(
  {
    stores: planStores,
    products: productsAs(planningLookUp),
    units: unitsAs(planningLookUp),
    warehouses: Warehouses.Warehouses,
    tools: lifecycleTools,
  },
  { concurrency: 1 },
);

const serviceOf = ({
  stores: { forecasts },
  products,
  units,
  warehouses,
  tools,
}: Effect.Success<typeof dependencies>): Forecasts.Implementation => {
  const { transact, insert, change, generate, ...common } = lifecycle(tools, {
    entity: Forecast.ENTITY,
    repository: forecasts,
    events: ForecastEvent,
    payload: ForecastEvent.payloadOf,
  });

  /** What is sold, and how much of it in its own unit. */
  const soldOf = Effect.fnUntraced(function* (
    variantId: Product.VariantId,
    quantity: Quantity.Quantity,
  ) {
    const product = yield* Effect.fromResult(
      Rules.productIn(yield* productsOf(products, [variantId]), variantId),
    );
    yield* Effect.fromResult(Demand.checkStocked(product, variantId));

    return {
      productId: product.id,
      quantity: yield* Effect.fromResult(
        Unit.convert(yield* unitsIn(units), quantity, product.baseUnit, { packaging: product }),
      ),
    };
  });

  return {
    ...common,
    create: Effect.fnUntraced(function* ({ quantity, ...input }) {
      const id = yield* generate(Forecast.ForecastId);
      const companyId = yield* Tenancy.currentCompany;
      return yield* transact(
        Effect.gen(function* () {
          yield* Effect.fromResult(Demand.checkPeriod(input));
          yield* checkWarehouse(warehouses, companyId, input.warehouseId);

          return yield* insert(
            new Forecast.Forecast({
              ...input,
              ...(yield* soldOf(input.variantId, quantity)),
              id,
              companyId,
              audit: yield* Audit.created,
            }),
          );
        }),
      );
    }),
    update: Effect.fnUntraced(function* (id, { quantity, ...input }, version) {
      return yield* change(id, Option.fromUndefinedOr(version), (current) =>
        Effect.gen(function* () {
          const next = patched(current, input);
          yield* Effect.fromResult(Demand.checkPeriod(next));
          const sold = yield* soldOf(current.variantId, quantity ?? current.quantity);

          return new Forecast.Forecast({ ...next, ...sold });
        }),
      );
    }),
  };
};

/** What `Forecasts` calls. */
export const forecasts = Effect.map(dependencies, serviceOf);
