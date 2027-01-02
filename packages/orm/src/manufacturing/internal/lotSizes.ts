/** What `LotSizes` does, over its store. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as LotSize from "@thomasfosterau/effect-biz/manufacturing/LotSize";
import * as LotSizeEvent from "@thomasfosterau/effect-biz/manufacturing/LotSizeEvent";
import type * as LotSizes from "@thomasfosterau/effect-biz/manufacturing/LotSizes";
import { Demand, Rules } from "@thomasfosterau/effect-biz/manufacturing/ProviderInternal";
import {
  lifecycle,
  lifecycleTools,
  patched,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { productsOf } from "../../catalogue/internal/reads.js";
import { productsAs } from "../../catalogue/internal/reading.js";
import { planningLookUp } from "./planLookUp.js";
import { planStores } from "./planStores.js";
import { checkWarehouse } from "./warehouse.js";

const dependencies = Effect.all(
  {
    stores: planStores,
    products: productsAs(planningLookUp),
    warehouses: Warehouses.Warehouses,
    tools: lifecycleTools,
  },
  { concurrency: 1 },
);

const serviceOf = ({
  stores: { lotSizes: repository },
  products,
  warehouses,
  tools,
}: Effect.Success<typeof dependencies>): LotSizes.Implementation => {
  const { transact, insert, change, generate, ...common } = lifecycle(tools, {
    entity: LotSize.ENTITY,
    repository,
    events: LotSizeEvent,
    payload: LotSizeEvent.payloadOf,
  });

  return {
    ...common,
    create: Effect.fnUntraced(function* (input) {
      const id = yield* generate(LotSize.LotSizeId);
      const companyId = yield* Tenancy.currentCompany;
      const { warehouseId, variantId } = input;
      return yield* transact(
        Effect.gen(function* () {
          yield* checkWarehouse(warehouses, companyId, warehouseId);
          const product = yield* Effect.fromResult(
            Rules.productIn(yield* productsOf(products, [variantId]), variantId),
          );
          yield* Effect.fromResult(Demand.checkStocked(product, variantId));
          const { items } = yield* repository
            .find({ eq: { warehouseId, variantId }, archived: "include" }, { limit: 1 })
            .pipe(Effect.catchTag("ValidationError", Effect.die));
          yield* refuseIf(
            Array.isReadonlyArrayNonEmpty(items),
            () =>
              new BizError.AlreadyExists({
                entity: LotSize.ENTITY,
                key: [warehouseId, variantId].join("/"),
              }),
          );

          return yield* insert(
            new LotSize.LotSize({
              ...input,
              id,
              companyId,
              unit: product.baseUnit,
              audit: yield* Audit.created,
            }),
          );
        }),
      );
    }),
    update: Effect.fnUntraced(function* (id, input, version) {
      return yield* change(id, Option.fromUndefinedOr(version), (current) =>
        Effect.succeed(new LotSize.LotSize(patched(current, input))),
      );
    }),
  };
};

/** What `LotSizes` calls. */
export const lotSizes = Effect.map(dependencies, serviceOf);
