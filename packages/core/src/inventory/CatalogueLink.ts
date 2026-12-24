/**
 * What the catalogue asks of inventory: how much of a product is free to
 * sell, and what it costs.
 *
 * See {@link layerUsage} for an example.
 *
 * @module
 */

import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as InventoryUsage from "../catalogue/InventoryUsage.js";
import * as ProductCosts from "../catalogue/ProductCosts.js";
import * as Decimal from "../Decimal.js";
import * as ExchangeRate from "../ExchangeRate.js";
import * as Money from "../Money.js";
import * as Rate from "../Rate.js";
import * as Tenancy from "../Tenancy.js";
import { availabilityReader } from "./internal/availability.js";
import { rowsOf } from "./internal/books.js";
import * as Costing from "./internal/costing.js";
import * as StockCostRepository from "./StockCostRepository.js";
import * as StockMoveRepository from "./StockMoveRepository.js";

const using = Effect.all(
  {
    moves: Effect.service(StockMoveRepository.StockMoveRepository),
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
 * import * as Kits from "@thomasfosterau/effect-biz/catalogue/Kits";
 * import * as CatalogueLink from "@thomasfosterau/effect-biz/inventory/CatalogueLink";
 *
 * // It needs only the repositories of inventory, so it goes beneath the catalogue.
 * export const layer = Kits.layer.pipe(Layer.provide(CatalogueLink.layerUsage));
 * ```
 */
export const layerUsage: Layer.Layer<
  InventoryUsage.InventoryUsage,
  never,
  Effect.Services<typeof using>
> = Layer.effect(
  InventoryUsage.InventoryUsage,
  Effect.map(using, ({ moves, availabilityOf }) =>
    InventoryUsage.InventoryUsage.of({
      hasStock: (variantIds) =>
        Arr.isReadonlyArrayNonEmpty(variantIds)
          ? moves.find({ in: { variantId: variantIds } }, { limit: 1 }).pipe(
              Effect.map(({ items }) => Arr.isReadonlyArrayNonEmpty(items)),
              Effect.catchTag("ValidationError", Effect.die),
            )
          : Effect.succeed(false),
      available: (variantIds) =>
        Effect.map(availabilityOf({ variantIds }), (rows) =>
          Arr.reduce(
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
);

const costing = Effect.all(
  {
    costs: Effect.service(StockCostRepository.StockCostRepository),
    rates: Effect.service(ExchangeRate.ExchangeRates),
  },
  { concurrency: 1 },
);

/**
 * Says what the stock of each variant cost, as the company values it, in place
 * of the catalogue's `ProductCosts.layerSuppliers`. The company is the one the
 * call is for. A variant that never came in, or that there is no exchange rate
 * for, is left out, and so is one that several companies value when the call
 * names none.
 */
export const layerCosts: Layer.Layer<
  ProductCosts.ProductCosts,
  never,
  Effect.Services<typeof costing>
> = Layer.effect(
  ProductCosts.ProductCosts,
  Effect.map(costing, ({ costs, rates }) =>
    ProductCosts.ProductCosts.of({
      costs: Effect.fnUntraced(function* ({ variantIds, currency, on }) {
        if (!Arr.isReadonlyArrayNonEmpty(variantIds)) return HashMap.empty();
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
            const isOnly = !Arr.some(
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
        return HashMap.fromIterable(Arr.getSomes(known));
      }),
    }),
  ),
);
