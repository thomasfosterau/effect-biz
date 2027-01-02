/** Reads several services share, of this module and of others. */

import type * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Query from "@thomasfosterau/effect-biz/Query";
import * as Category from "@thomasfosterau/effect-biz/catalogue/Category";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import type { Kitting } from "@thomasfosterau/effect-biz/catalogue/ProviderInternal";
import * as Unit from "@thomasfosterau/effect-biz/catalogue/Unit";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import type { CatalogueStores } from "./stores.js";

type Stores = CatalogueStores["Service"];

/** Every unit the tenant has, archived ones too unless asked: quantities still name them. */
export const unitsIn = (
  units: Pick<Stores["units"], "find">,
  archived: Query.Archived = "include",
) =>
  everyPage((request) => units.find({ archived }, request)).pipe(
    Effect.catchTag("ValidationError", Effect.die),
    Effect.map(Unit.unitsOf),
  );

/** The tenant's whole category tree, archived ones too. */
export const treeIn = (categories: Stores["categories"]) =>
  everyPage((request) => categories.find({ archived: "include" }, request)).pipe(
    Effect.catchTag("ValidationError", Effect.die),
    Effect.map(Category.treeOf),
  );

/** The products these variants are of, archived or not; a variant there is none of is left out. */
export const productsOf = (
  products: Pick<Stores["products"], "find">,
  variantIds: ReadonlyArray<Product.VariantId>,
) => {
  const wanted = Array.dedupe(variantIds);
  return Array.isReadonlyArrayNonEmpty(wanted)
    ? everyPage((request: Page.Request) =>
        products.find({ variantIds: wanted, archived: "include" }, request),
      ).pipe(
        Effect.catchTag("ValidationError", Effect.die),
        Effect.map((found): Kitting.ByVariant =>
          HashMap.fromIterable(
            Array.flatMap(found, (product) =>
              Array.map(product.variants, ({ id }) => [id, product] as const),
            ),
          ),
        ),
      )
    : Effect.succeed<Kitting.ByVariant>(HashMap.empty());
};

/**
 * The products of these variants, and of every kit's components however deep,
 * by a read for each depth. A kit that comes round again is read once.
 */
export const reachable = (
  products: Pick<Stores["products"], "find">,
  variantIds: ReadonlyArray<Product.VariantId>,
  found: Kitting.ByVariant = HashMap.empty(),
): Effect.Effect<
  Kitting.ByVariant,
  Effect.Error<ReturnType<typeof productsOf>>,
  Effect.Services<ReturnType<typeof productsOf>>
> =>
  Effect.flatMap(productsOf(products, variantIds), (read) => {
    const all = HashMap.union(found, read);
    const next = Array.filter(
      Array.flatMap(Array.fromIterable(HashMap.values(read)), componentsOf),
      (id) => !HashMap.has(all, id),
    );
    return Array.isReadonlyArrayNonEmpty(next)
      ? reachable(products, next, all)
      : Effect.succeed(all);
  });

/** Every variant that may be a component of a product. */
const componentsOf = ({ kit }: Product.Product): ReadonlyArray<Product.VariantId> =>
  Array.flatMap(Option.toArray(kit), ({ components }) =>
    Array.flatMap(components, ({ choices }) => Array.map(choices, ({ variantId }) => variantId)),
  );
