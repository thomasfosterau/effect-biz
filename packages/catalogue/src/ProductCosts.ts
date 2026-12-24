/**
 * What a product costs the business, for prices that are so much more than
 * that. Inventory's valuation can answer it; until there is one,
 * {@link layerSuppliers} takes what the supplier to turn to first charges.
 *
 * See {@link layerNone} for an example.
 *
 * @module
 */

import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import type * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { productsOf, unitsIn } from "./internal/reads.js";
import { everyPage } from "./internal/service.js";
import type * as Product from "./Product.js";
import * as ProductRepository from "./ProductRepository.js";
import * as SupplierProduct from "./SupplierProduct.js";
import * as SupplierProductRepository from "./SupplierProductRepository.js";
import * as Unit from "./Unit.js";
import * as UnitRepository from "./UnitRepository.js";

/** Which costs are wanted. */
export interface Request {
  /** The variants. */
  readonly variantIds: ReadonlyArray<Product.VariantId>;
  /** The currency to give them in. */
  readonly currency: Currency.CurrencyCode;
  /** The day. */
  readonly on: CalendarDate.CalendarDate;
}

/** The port to what products cost. */
export class ProductCosts extends Context.Service<
  ProductCosts,
  {
    /** What one of each variant's base unit costs, in the currency asked for; one it does not know is left out. */
    readonly costs: (
      request: Request,
    ) => Effect.Effect<
      HashMap.HashMap<Product.VariantId, Money.Money>,
      BizError.Unavailable,
      Tenancy.TenantContext
    >;
  }
>()("@effect-biz-catalogue/ProductCosts/ProductCosts") {}

/**
 * No costs, for a business that prices nothing by them.
 *
 * @example
 * ```ts
 * import { Effect, HashMap } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as ProductCosts from "@thomasfosterau/effect-biz-catalogue/ProductCosts";
 *
 * const program = ProductCosts.ProductCosts.use(({ costs }) =>
 *   costs({
 *     variantIds: [],
 *     currency: Currency.make("AUD"),
 *     on: CalendarDate.CalendarDate.make("2026-03-01"),
 *   }),
 * ).pipe(
 *   Effect.provide(ProductCosts.layerNone),
 *   Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 * );
 * console.log(HashMap.size(Effect.runSync(program))); // 0
 * ```
 */
export const layerNone: Layer.Layer<ProductCosts> = Layer.succeed(
  ProductCosts,
  ProductCosts.of({ costs: () => Effect.succeed(HashMap.empty()) }),
);

const dependencies = Effect.all(
  {
    terms: Effect.service(SupplierProductRepository.SupplierProductRepository),
    products: Effect.service(ProductRepository.ProductRepository),
    units: Effect.service(UnitRepository.UnitRepository),
  },
  { concurrency: 1 },
);

/** What one of the base unit costs in an offer for one of it. */
const costIn = (
  terms: SupplierProduct.SupplierProduct,
  product: Product.Product,
  units: Unit.Units,
  { currency, on }: Request,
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
 */
export const layerSuppliers = (
  rounding: Rounding.RoundingPolicy,
): Layer.Layer<ProductCosts, never, Effect.Services<typeof dependencies>> =>
  Layer.effect(
    ProductCosts,
    Effect.map(dependencies, ({ terms, products, units }) =>
      ProductCosts.of({
        costs: Effect.fn("ProductCosts.costs")(function* (request) {
          const known = yield* unitsIn(units);
          const found = yield* productsOf(products, request.variantIds);
          const offered = yield* everyPage((page) =>
            terms.find({ in: { variantId: request.variantIds } }, page),
          ).pipe(Effect.catchTag("ValidationError", Effect.die));
          const ranked = Arr.sort(offered, SupplierProduct.Rank);
          return HashMap.fromIterable(
            Arr.getSomes(
              Arr.map(Arr.fromIterable(HashMap.entries(found)), ([variantId, product]) =>
                Option.map(
                  Arr.findFirst(ranked, (each) =>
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
  );
