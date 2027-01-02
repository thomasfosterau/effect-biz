/**
 * What the catalogue asks of inventory: how much of a product is free to
 * sell, and what it costs.
 *
 * See {@link layerUsage} for an example.
 *
 * @module
 */

import { availabilityReader } from "./internal/availability.js";
import { rowsOf } from "./internal/books.js";
import { InventoryStores, type InventoryNeeds } from "./internal/stores.js";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import { Costing } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Rate from "@thomasfosterau/effect-biz/Rate";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

const using = Effect.all(
  {
    moves: InventoryStores.from("moves"),
    availabilityOf: availabilityReader,
  },
  { concurrency: 1 },
);

/**
 * Says how much of each variant is free to promise, in every warehouse of the
 * tenant's together, and whether it ever moved. In place of the catalogue's
 * `InventoryUsage.layerNone`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as Catalogue from "@thomasfosterau/effect-biz-orm/catalogue/Catalogue";
 * import * as CatalogueLink from "@thomasfosterau/effect-biz-orm/inventory/CatalogueLink";
 *
 * // It needs only the repositories of inventory, so it goes beneath the catalogue.
 * export const layer = Catalogue.layer({ rounding: "half-from-zero" }).pipe(
 *   Layer.provide([CatalogueLink.layerUsage, CatalogueLink.layerCosts]),
 * );
 * ```
 */
export const layerUsage: Layer.Layer<
  InventoryUsage.InventoryUsage,
  never,
  InventoryNeeds<typeof using>
> = Layer.effect(
  InventoryUsage.InventoryUsage,
  Effect.map(using, ({ moves, availabilityOf }) =>
    InventoryUsage.InventoryUsage.of({
      hasStock: (variantIds) =>
        Array.isReadonlyArrayNonEmpty(variantIds)
          ? moves.find({ in: { variantId: variantIds } }, { limit: 1 }).pipe(
              Effect.map(({ items }) => Array.isReadonlyArrayNonEmpty(items)),
              Effect.catchTag("ValidationError", Effect.die),
            )
          : Effect.succeed(false),
      available: (variantIds) =>
        Effect.map(availabilityOf({ variantIds }), (rows) =>
          Array.reduce(
            rows,
            HashMap.empty<(typeof variantIds)[number], BigDecimal.BigDecimal>(),
            (sums, { variantId, available }) =>
              HashMap.set(
                sums,
                variantId,
                BigDecimal.sum(
                  Option.getOrElse(HashMap.get(sums, variantId), () => Decimal.zero),
                  available,
                ),
              ),
          ),
        ),
    }),
  ),
).pipe(Layer.provide(InventoryStores.layer));

const costing = Effect.all(
  {
    costs: InventoryStores.from("costs"),
    rates: Effect.service(ExchangeRate.ExchangeRates),
  },
  { concurrency: 1 },
);

/**
 * Says what the stock of each variant cost, as the company values it, in place
 * of the suppliers' prices of `SupplierCosts.layer`. The company is the one the
 * call is for. A variant that never came in, or that there is no exchange rate
 * for, is left out, and so is one that several companies value when the call
 * names none.
 */
export const layerCosts: Layer.Layer<
  ProductCosts.ProductCosts,
  never,
  InventoryNeeds<typeof costing>
> = Layer.effect(
  ProductCosts.ProductCosts,
  Effect.map(costing, ({ costs, rates }) =>
    ProductCosts.ProductCosts.of({
      costs: Effect.fnUntraced(function* ({ variantIds, currency, on }) {
        if (!Array.isReadonlyArrayNonEmpty(variantIds)) return HashMap.empty();
        const company = yield* Effect.serviceOption(Tenancy.CompanyContext);
        const rows = yield* rowsOf((page) =>
          costs.find(
            {
              ...(Option.isSome(company) && { eq: { companyId: company.value.companyId } }),
              in: { variantId: variantIds },
            },
            page,
          ),
        );
        const known = yield* Effect.forEach(
          rows,
          Effect.fnUntraced(function* (row) {
            const isOnly = !Array.some(
              rows,
              ({ id, variantId }) => variantId === row.variantId && id !== row.id,
            );
            const cost = Option.filter(Costing.currentCost(row), () => isOnly);
            if (Option.isNone(cost)) return Option.none();
            const rate = yield* rates.rate({ from: row.currency, to: currency, on }).pipe(
              Effect.asSome,
              Effect.catchTag("BusinessRuleViolation", () => Effect.succeedNone),
            );

            return Option.map(
              rate,
              (each) =>
                [
                  row.variantId,
                  Money.make(Rate.apply(cost.value, each.rate, Costing.unitCostRounding), currency),
                ] as const,
            );
          }),
          { concurrency: 1 },
        );

        return HashMap.fromIterable(Array.getSomes(known));
      }),
    }),
  ),
).pipe(Layer.provide(InventoryStores.layer));
