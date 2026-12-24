/**
 * The persistence port for products, and its in-memory layer.
 *
 * `./Products` is how a host changes a product: a repository checks no
 * policy, and its writes record no event.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as Memory from "@thomasfosterau/effect-biz/Memory";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Query from "@thomasfosterau/effect-biz/Query";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Struct from "effect/Struct";
import type * as Category from "./Category.js";
import * as Products from "./internal/products.js";
import type { PortOf } from "./internal/service.js";
import * as Product from "./Product.js";

/**
 * A query over products: core's `Query`, whose `search` matches a name in any
 * language and the SKUs, and conditions of its own. All must hold; a list
 * holds of a product with any one of its values.
 */
export interface ProductQuery extends Query.Query<Product.Product> {
  /** Products with a variant of one of these SKUs, in any case. */
  readonly skus?: ReadonlyArray<string>;
  /** Products with one of these numbers on a variant or a pack of it. */
  readonly barcodes?: ReadonlyArray<string>;
  /** The products these variants are of. */
  readonly variantIds?: ReadonlyArray<Product.VariantId>;
  /** Products in one of these categories themselves, not in one within it. */
  readonly categoryIds?: ReadonlyArray<Category.CategoryId>;
  /** Kits that one of these variants may be a component of. */
  readonly componentIds?: ReadonlyArray<Product.VariantId>;
  /** Products with a variant that has this option. */
  readonly option?: Product.VariantOption;
}

/**
 * Whether a product meets the conditions a {@link ProductQuery} adds to
 * core's `Query`, and its `search`. What every implementation's `find` must
 * agree with.
 */
export const matches: (product: Product.Product, query: ProductQuery) => boolean = Products.matches;

/** A product as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Entity.make(Product.ENTITY, Product.Product);

/** The shape of {@link ProductRepository}. */
export interface Port extends Omit<PortOf<typeof entity>, "find"> {
  /** One page of the tenant's products that match the query. */
  readonly find: (
    query: ProductQuery,
    request?: Page.Request,
  ) => ReturnType<PortOf<typeof entity>["find"]>;
}

/** The persistence port for products, scoped to the current tenant. */
export class ProductRepository extends Context.Service<ProductRepository, Port>()(
  "@effect-biz-catalogue/ProductRepository/ProductRepository",
) {}

/**
 * An in-memory repository of products, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as ProductRepository from "@thomasfosterau/effect-biz-catalogue/ProductRepository";
 *
 * const program = Effect.gen(function* () {
 *   const products = yield* ProductRepository.ProductRepository;
 *   return (yield* products.find({ skus: ["TEE-XL"] })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(ProductRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<ProductRepository> = Layer.effect(
  ProductRepository,
  Effect.map(Memory.makeStore<Product.ProductId, Product.Product>(), (store) =>
    ProductRepository.of({
      ...Memory.repository(store, entity),
      find: (query, request) =>
        Effect.flatMap(Memory.rows(store), (rows) =>
          Effect.fromResult(
            Query.run(
              Arr.filter(HashMap.toValues(rows), (product) => matches(product, query)),
              Struct.omit(query, ["search"]),
              request,
            ),
          ),
        ),
    }),
  ),
);
