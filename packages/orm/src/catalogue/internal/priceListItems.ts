/** What `PriceListItems` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Category from "@thomasfosterau/effect-biz/catalogue/Category";
import * as PriceList from "@thomasfosterau/effect-biz/catalogue/PriceList";
import * as PriceListItem from "@thomasfosterau/effect-biz/catalogue/PriceListItem";
import * as PriceListItemEvent from "@thomasfosterau/effect-biz/catalogue/PriceListItemEvent";
import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Unit from "@thomasfosterau/effect-biz/catalogue/Unit";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import { lifecycle, lifecycleTools, patched } from "@thomasfosterau/effect-biz/ProviderInternal";
import { violation } from "@thomasfosterau/effect-biz/catalogue/ProviderInternal";
import { productsOf, unitsIn } from "./reads.js";
import { CatalogueStores } from "./stores.js";

const dependencies = Effect.all(
  {
    repository: CatalogueStores.from("priceListItems"),
    lists: CatalogueStores.from("priceLists"),
    products: CatalogueStores.from("products"),
    categories: CatalogueStores.from("categories"),
    units: CatalogueStores.from("units"),
    tools: lifecycleTools,
  },
  { concurrency: 1 },
);

/** Refuses prices that a list can't have. */
const checkBreaks = (
  { currency, base }: PriceList.PriceList,
  breaks: PriceListItem.Breaks,
): Effect.Effect<void, BizError.BusinessRuleViolation> => {
  if (
    Array.some(
      breaks,
      ({ pricing }) => Predicate.isTagged(pricing, "Fixed") && pricing.price.currency !== currency,
    )
  ) {
    return violation("currency-differs", `The price list is in ${currency}`, { currency });
  }
  return Option.isNone(base) &&
    Array.some(breaks, ({ pricing }) => Predicate.isTagged(pricing, "OffBase"))
    ? violation("no-base-list", "The price list is not based on another")
    : Effect.void;
};

const serviceOf = ({
  repository,
  lists,
  products,
  categories,
  units,
  tools,
}: Effect.Success<typeof dependencies>): PriceListItems.Implementation => {
  const { transact, insert, change, generate, ...common } = lifecycle(tools, {
    entity: PriceListItem.ENTITY,
    repository,
    events: PriceListItemEvent,
    payload: ({ id, priceListId }: PriceListItem.PriceListItem) => ({
      priceListItemId: id,
      priceListId,
    }),
  });

  /** How what an item prices is counted, when that is one product. */
  const packagingOf = ({
    targetKind,
    targetId,
  }: Pick<PriceListItem.PriceListItem, "targetKind" | "targetId">) =>
    Match.value(targetKind).pipe(
      Match.when("category", () =>
        BizError.decodeUnknown(Category.CategoryId)(targetId).pipe(
          Effect.flatMap(categories.get),
          Effect.as(Option.none<Product.Product>()),
        ),
      ),
      Match.when("product", () =>
        BizError.decodeUnknown(Product.ProductId)(targetId).pipe(
          Effect.flatMap(products.get),
          Effect.asSome,
        ),
      ),
      Match.when("variant", () =>
        Effect.gen(function* () {
          const variantId = yield* BizError.decodeUnknown(Product.VariantId)(targetId);
          const found = HashMap.get(yield* productsOf(products, [variantId]), variantId);

          return Option.isSome(found)
            ? found
            : yield* new BizError.NotFound({ entity: "Variant", id: variantId });
        }),
      ),
      Match.exhaustive,
    );

  return {
    ...common,
    create: Effect.fnUntraced(function* (input) {
      const id = yield* generate(PriceListItem.PriceListItemId);
      const { priceListId, targetKind, targetId, unit, breaks } = input;
      return yield* transact(
        Effect.gen(function* () {
          yield* checkBreaks(yield* lists.get(priceListId), breaks);
          const known = yield* unitsIn(units);
          yield* Effect.fromResult(Unit.definitionOf(known, unit));
          const packaging = yield* packagingOf(input);
          yield* Effect.forEach(
            Option.toArray(packaging),
            (product) =>
              Effect.fromOption(Unit.ratio(known, unit, product.baseUnit, product), () =>
                Unit.undefinedConversion(unit, product.baseUnit),
              ),
            { concurrency: 1 },
          );
          const { items } = yield* repository.find({ eq: { priceListId, targetId, unit } });
          if (Array.isReadonlyArrayNonEmpty(items)) {
            return yield* violation(
              "item-exists",
              "The price list has an item for that in the unit already",
              { priceListItemId: items[0].id },
            );
          }
          return yield* insert(
            new PriceListItem.PriceListItem({
              id,
              priceListId,
              targetKind,
              targetId,
              unit,
              breaks,
              audit: yield* Audit.created,
            }),
          );
        }),
      );
    }),
    update: Effect.fnUntraced(function* (id, { breaks }, version) {
      return yield* change(id, Option.fromUndefinedOr(version), (current) =>
        Effect.gen(function* () {
          yield* checkBreaks(yield* lists.get(current.priceListId), breaks);

          return new PriceListItem.PriceListItem(patched(current, { breaks }));
        }),
      );
    }),
  };
};

/** What `PriceListItems` calls. */
export const priceListItems = Effect.map(dependencies, serviceOf);
