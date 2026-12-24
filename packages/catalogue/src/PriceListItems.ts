/**
 * The price list item service: what each thing costs on a price list.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./PriceListItemEvent`) in
 * one unit of work.
 *
 * See {@link PriceListItems} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Parties from "@thomasfosterau/effect-biz-party/Parties";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as Category from "./Category.js";
import * as CategoryRepository from "./CategoryRepository.js";
import { violation } from "./internal/products.js";
import { productsOf, unitsIn } from "./internal/reads.js";
import {
  type Crud,
  crud,
  patched,
  toolkit,
  validated,
  type Verb,
  verbs,
} from "./internal/service.js";
import type * as PriceList from "./PriceList.js";
import * as PriceListItem from "./PriceListItem.js";
import * as PriceListItemEvent from "./PriceListItemEvent.js";
import * as PriceListItemRepository from "./PriceListItemRepository.js";
import * as PriceListRepository from "./PriceListRepository.js";
import * as Product from "./Product.js";
import * as ProductRepository from "./ProductRepository.js";
import * as Unit from "./Unit.js";
import * as UnitRepository from "./UnitRepository.js";

/** The actions this service authorises, on `PriceListItem::"<id>"` or `PriceListItem::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"price-list-item", Verb> = Authorization.catalogue({
  resource: "price-list-item",
  entityType: PriceListItem.ENTITY,
  verbs,
});

/** What creating or changing one fails with. */
export type ChangeError = Parties.CommandError | BizError.BusinessRuleViolation;

/** The price list item service's shape: `find({ eq: { priceListId } })` for a list's. */
export interface Service extends Crud<PriceListItem.PriceListItem, PriceListItem.PriceListItemId> {
  /**
   * Prices a variant, a product or a category on a list, in a unit. A list
   * has one item for each of them in a unit: a second is
   * `catalogue.item-exists`. A price in another currency than the list's is
   * `catalogue.currency-differs`; one off the base of a list that has none,
   * `catalogue.no-base-list`.
   */
  readonly create: (
    input: PriceListItem.CreateInput,
  ) => Effect.Effect<
    PriceListItem.PriceListItem,
    Exclude<ChangeError, BizError.InvalidTransition>,
    Parties.CallContext
  >;
  /** Changes the item's prices. */
  readonly update: (
    id: PriceListItem.PriceListItemId,
    input: PriceListItem.UpdateInput,
    version?: number,
  ) => Effect.Effect<PriceListItem.PriceListItem, ChangeError, Parties.CallContext>;
}

const dependencies = Effect.all(
  {
    repository: Effect.service(PriceListItemRepository.PriceListItemRepository),
    lists: Effect.service(PriceListRepository.PriceListRepository),
    products: Effect.service(ProductRepository.ProductRepository),
    categories: Effect.service(CategoryRepository.CategoryRepository),
    units: Effect.service(UnitRepository.UnitRepository),
    tools: toolkit,
  },
  { concurrency: 1 },
);

/** Refuses prices that a list can't have. */
const checkBreaks = (
  { currency, base }: PriceList.PriceList,
  breaks: PriceListItem.Breaks,
): Effect.Effect<void, BizError.BusinessRuleViolation> => {
  if (
    Arr.some(
      breaks,
      ({ pricing }) => P.isTagged(pricing, "Fixed") && pricing.price.currency !== currency,
    )
  ) {
    return violation("currency-differs", `The price list is in ${currency}`, { currency });
  }
  return Option.isNone(base) && Arr.some(breaks, ({ pricing }) => P.isTagged(pricing, "OffBase"))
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
}: Effect.Success<typeof dependencies>): Service => {
  const { authorize, transact, insert, change, generate, ...common } = crud(tools, {
    entity: PriceListItem.ENTITY,
    actions,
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
    create: Effect.fn("PriceListItems.create")(function* (raw) {
      const input = yield* validated(PriceListItem.CreateInput, raw);
      yield* authorize("create", "*");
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
          if (Arr.isReadonlyArrayNonEmpty(items)) {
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
    update: Effect.fn("PriceListItems.update")(function* (id, raw, version) {
      const { breaks } = yield* validated(PriceListItem.UpdateInput, raw);
      yield* authorize("update", id);
      return yield* change(id, Option.fromUndefinedOr(version), (current) =>
        Effect.gen(function* () {
          yield* checkBreaks(yield* lists.get(current.priceListId), breaks);
          return new PriceListItem.PriceListItem(patched(current, { breaks }));
        }),
      );
    }),
  };
};

/**
 * The {@link PriceListItems} service.
 *
 * @example
 * ```ts
 * import * as PriceListItems from "@thomasfosterau/effect-biz-catalogue/PriceListItems";
 *
 * console.log(PriceListItems.actions.action("create")); // "price-list-item:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PriceListItems extends Context.Service<PriceListItems, Service>()(
  "@effect-biz-catalogue/PriceListItems/PriceListItems",
) {}

/** The {@link PriceListItems} service's layer. */
export const layer: Layer.Layer<
  PriceListItems,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(PriceListItems, Effect.map(dependencies, serviceOf));
