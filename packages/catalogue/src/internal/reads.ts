/** Reads several services share. None checks a policy: its caller has. */
import type * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Query from "@thomasfosterau/effect-biz/Query";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Category from "../Category.js";
import type * as CategoryRepository from "../CategoryRepository.js";
import type * as Product from "../Product.js";
import type * as ProductRepository from "../ProductRepository.js";
import * as Unit from "../Unit.js";
import type * as UnitRepository from "../UnitRepository.js";
import { everyPage } from "./service.js";

/** Every unit the tenant has, archived ones too unless asked: quantities still name them. */
export const unitsIn = (
  units: UnitRepository.UnitRepository["Service"],
  archived: Query.Archived = "include",
) =>
  everyPage((request) => units.find({ archived }, request)).pipe(
    Effect.catchTag("ValidationError", Effect.die),
    Effect.map(Unit.unitsOf),
  );

/** The tenant's whole category tree, archived ones too. */
export const treeIn = (categories: CategoryRepository.CategoryRepository["Service"]) =>
  everyPage((request) => categories.find({ archived: "include" }, request)).pipe(
    Effect.catchTag("ValidationError", Effect.die),
    Effect.map(Category.treeOf),
  );

/** Products by the ids of their variants. */
export type ByVariant = HashMap.HashMap<Product.VariantId, Product.Product>;

/** The products these variants are of, archived or not; a variant there is none of is left out. */
export const productsOf = (
  products: ProductRepository.Port,
  variantIds: ReadonlyArray<Product.VariantId>,
) => {
  const wanted = Arr.dedupe(variantIds);
  return Arr.isReadonlyArrayNonEmpty(wanted)
    ? everyPage((request: Page.Request) =>
        products.find({ variantIds: wanted, archived: "include" }, request),
      ).pipe(
        Effect.catchTag("ValidationError", Effect.die),
        Effect.map((found): ByVariant =>
          HashMap.fromIterable(
            Arr.flatMap(found, (product) =>
              Arr.map(product.variants, ({ id }) => [id, product] as const),
            ),
          ),
        ),
      )
    : Effect.succeed<ByVariant>(HashMap.empty());
};

/**
 * The products of these variants, and of every kit's components however deep,
 * by a read for each depth. A kit that comes round again is read once.
 */
export const reachable = (
  products: ProductRepository.Port,
  variantIds: ReadonlyArray<Product.VariantId>,
  found: ByVariant = HashMap.empty(),
): Effect.Effect<
  ByVariant,
  Effect.Error<ReturnType<typeof productsOf>>,
  Effect.Services<ReturnType<typeof productsOf>>
> =>
  Effect.flatMap(productsOf(products, variantIds), (read) => {
    const all = HashMap.union(found, read);
    const next = Arr.filter(
      Arr.flatMap(Arr.fromIterable(HashMap.values(read)), componentsOf),
      (id) => !HashMap.has(all, id),
    );
    return Arr.isReadonlyArrayNonEmpty(next) ? reachable(products, next, all) : Effect.succeed(all);
  });

/** Every variant that may be a component of a product. */
const componentsOf = ({ kit }: Product.Product): ReadonlyArray<Product.VariantId> =>
  Arr.flatMap(Option.toArray(kit), ({ components }) =>
    Arr.flatMap(components, ({ choices }) => Arr.map(choices, ({ variantId }) => variantId)),
  );
