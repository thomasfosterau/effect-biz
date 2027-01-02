/**
 * What products cost, from what suppliers charge for them: the catalogue's
 * `ProductCosts` for a host that values no stock.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import type * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as SupplierProduct from "@thomasfosterau/effect-biz/catalogue/SupplierProduct";
import * as Unit from "@thomasfosterau/effect-biz/catalogue/Unit";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { productsOf, unitsIn } from "./internal/reads.js";
import { CatalogueStores, type WithoutCatalogue } from "./internal/stores.js";

const dependencies = Effect.all(
  {
    terms: CatalogueStores.from("supplierProducts"),
    products: CatalogueStores.from("products"),
    units: CatalogueStores.from("units"),
  },
  { concurrency: 1 },
);

/** What one of the base unit costs in an offer for one of it. */
const costIn = (
  terms: SupplierProduct.SupplierProduct,
  product: Product.Product,
  units: Unit.Units,
  { currency, on }: ProductCosts.Request,
  rounding: Rounding.RoundingPolicy,
): Option.Option<Money.Money> =>
  Option.gen(function* () {
    const offer = yield* Option.flatten(
      Result.getSuccess(
        SupplierProduct.offerOf(terms, product, units, {
          variantId: terms.variantId,
          quantity: new Quantity.Quantity({ amount: Decimal.one, unit: product.baseUnit }),
          currency,
          on,
        }),
      ),
    );
    const { numerator, denominator } = yield* Unit.ratio(
      units,
      terms.unit,
      product.baseUnit,
      SupplierProduct.packagingOf(terms, product),
    );
    const cost = yield* Decimal.divide(
      BigDecimal.multiply(offer.unitPrice.amount, denominator),
      numerator,
      rounding,
    );

    return Money.make(cost, currency);
  });

/**
 * The costs from suppliers' terms: what the first of them with a price would
 * charge for the least they sell, shared out over the base unit and rounded
 * with a policy.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
 * import * as Catalogue from "@thomasfosterau/effect-biz-orm/catalogue/Catalogue";
 * import * as SupplierCosts from "@thomasfosterau/effect-biz-orm/catalogue/SupplierCosts";
 *
 * // It needs only the repositories of the catalogue, so it goes beneath it.
 * const layer = Catalogue.layer({ rounding: "half-from-zero" }).pipe(
 *   Layer.provide(
 *     SupplierCosts.layer(new Rounding.RoundingPolicy({ mode: "half-even", scale: 6 })),
 *   ),
 * );
 * console.log(Layer.isLayer(layer)); // true
 * ```
 */
export const layer = (
  rounding: Rounding.RoundingPolicy,
): Layer.Layer<ProductCosts.ProductCosts, never, WithoutCatalogue<never>> =>
  Layer.effect(
    ProductCosts.ProductCosts,
    Effect.map(dependencies, ({ terms, products, units }) =>
      ProductCosts.ProductCosts.of({
        costs: Effect.fn("ProductCosts.costs")(function* (request) {
          const known = yield* unitsIn(units);
          const found = yield* productsOf(products, request.variantIds);
          const offered = yield* everyPage((page) =>
            terms.find({ in: { variantId: request.variantIds } }, page),
          ).pipe(Effect.catchTag("ValidationError", Effect.die));

          const ranked = Array.sort(offered, SupplierProduct.Rank);
          return HashMap.fromIterable(
            Array.getSomes(
              Array.map(Array.fromIterable(HashMap.entries(found)), ([variantId, product]) =>
                Option.map(
                  Array.findFirst(ranked, (each) =>
                    each.variantId === variantId
                      ? costIn(each, product, known, request, rounding)
                      : Option.none(),
                  ),
                  (cost) => [variantId, cost] as const,
                ),
              ),
            ),
          );
        }),
      }),
    ),
  ).pipe(Layer.provide(CatalogueStores.layer));
