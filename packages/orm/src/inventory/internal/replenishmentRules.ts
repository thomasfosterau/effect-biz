/** What `ReplenishmentRules` does, over the stores. */

import { replenishing } from "./replenishing.js";
import { InventoryStores } from "./stores.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as ProductRepository from "@thomasfosterau/effect-biz/catalogue/ProductRepository";
import { productsOf } from "@thomasfosterau/effect-biz/catalogue/ProviderInternal";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import { violation } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import * as ReplenishmentEvent from "@thomasfosterau/effect-biz/inventory/ReplenishmentEvent";
import * as ReplenishmentRule from "@thomasfosterau/effect-biz/inventory/ReplenishmentRule";
import * as ReplenishmentRules from "@thomasfosterau/effect-biz/inventory/ReplenishmentRules";
import { patched, refuseIf } from "@thomasfosterau/effect-biz/ProviderInternal";
import { lifecycle, lifecycleTools } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";

const dependencies = Effect.all(
  {
    repository: InventoryStores.from("rules"),
    warehouses: InventoryStores.from("warehouses"),
    products: Effect.service(ProductRepository.ProductRepository),
    looking: replenishing,
    tools: lifecycleTools,
  },
  { concurrency: 1 },
);

const serviceOf = ({
  repository,
  warehouses,
  products,
  looking,
  tools,
}: Effect.Success<typeof dependencies>): ReplenishmentRules.Implementation => {
  const { transact, insert, change, generate, ...common } = lifecycle(tools, {
    entity: ReplenishmentRule.ENTITY,
    repository,
    events: ReplenishmentEvent,
    payload: ReplenishmentEvent.payloadOf,
  });

  return {
    ...common,
    create: Effect.fnUntraced(function* ({ safetyStock, seasons, route, ...input }) {
      const id = yield* generate(ReplenishmentRule.RuleId);
      const { warehouseId, variantId } = input;
      return yield* transact(
        Effect.gen(function* () {
          const { companyId } = yield* warehouses.get(warehouseId);
          const product = yield* Effect.fromOption(
            HashMap.get(yield* productsOf(products, [variantId]), variantId),
            () => violation("unknown-variant", "There is no such variant", { variantId }),
          );
          yield* refuseIf(product.kind !== "stocked", () =>
            violation("not-stocked", "It is not kept in stock", { variantId }),
          );
          const { items } = yield* repository
            .find({ eq: { warehouseId, variantId }, archived: "include" }, { limit: 1 })
            .pipe(Effect.catchTag("ValidationError", Effect.die));
          yield* refuseIf(
            Array.isReadonlyArrayNonEmpty(items),
            () =>
              new BizError.AlreadyExists({
                entity: ReplenishmentRule.ENTITY,
                key: [warehouseId, variantId].join("/"),
              }),
          );
          return yield* insert(
            new ReplenishmentRule.ReplenishmentRule({
              ...input,
              id,
              companyId,
              unit: product.baseUnit,
              safetyStock: safetyStock ?? Decimal.zero,
              seasons: seasons ?? [],
              route: route ?? "buy",
              signal: Option.none(),
              audit: yield* Audit.created,
            }),
          );
        }),
      );
    }),
    update: Effect.fnUntraced(function* (id, input, version) {
      return yield* change(id, Option.fromUndefinedOr(version), (rule) =>
        Effect.succeed(new ReplenishmentRule.ReplenishmentRule(patched(rule, input))),
      );
    }),
    evaluate: Effect.fnUntraced(function* ({ warehouseId, variantIds } = {}) {
      return yield* looking.evaluate({
        companyId: yield* Tenancy.currentCompany,
        ...(warehouseId !== undefined && { warehouseIds: [warehouseId] }),
        ...(variantIds !== undefined && { variantIds }),
      });
    }),
  };
};

/** What `ReplenishmentRules` calls. */
export const replenishmentRules = Effect.map(dependencies, serviceOf);
