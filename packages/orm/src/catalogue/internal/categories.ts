/** What `Categories` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Category from "@thomasfosterau/effect-biz/catalogue/Category";
import * as CategoryEvent from "@thomasfosterau/effect-biz/catalogue/CategoryEvent";
import * as Categories from "@thomasfosterau/effect-biz/catalogue/Categories";
import { lifecycle, lifecycleTools, patched } from "@thomasfosterau/effect-biz/ProviderInternal";
import { violation } from "@thomasfosterau/effect-biz/catalogue/ProviderInternal";
import { treeIn } from "./reads.js";
import { CatalogueStores } from "./stores.js";

const dependencies = Effect.all(
  {
    repository: CatalogueStores.from("categories"),
    tools: lifecycleTools,
  },
  { concurrency: 1 },
);

const serviceOf = ({
  repository,
  tools,
}: Effect.Success<typeof dependencies>): Categories.Implementation => {
  const { transact, insert, change, generate, ...common } = lifecycle(tools, {
    entity: Category.ENTITY,
    repository,
    events: CategoryEvent,
    payload: ({ id }: Category.Category) => ({ categoryId: id }),
  });

  /** Refuses a parent there is none of, or that is within the category itself. */
  const checkParent = Effect.fnUntraced(function* (
    id: Category.CategoryId,
    parentId: Category.CategoryId,
  ) {
    yield* repository.get(parentId);
    const path = Category.pathOf(yield* treeIn(repository), parentId);

    return Array.contains(path, id)
      ? yield* violation("category-cycle", "A category cannot be within itself")
      : path;
  });

  return {
    ...common,
    create: Effect.fnUntraced(function* (input) {
      const id = yield* generate(Category.CategoryId);
      const parentId = Option.fromUndefinedOr(input.parentId);
      return yield* transact(
        Effect.gen(function* () {
          yield* Effect.forEach(Option.toArray(parentId), repository.get, { concurrency: 1 });
          return yield* insert(
            new Category.Category({ id, name: input.name, parentId, audit: yield* Audit.created }),
          );
        }),
      );
    }),
    update: Effect.fnUntraced(function* (id, input, version) {
      return yield* change(id, Option.fromUndefinedOr(version), (category) =>
        Effect.gen(function* () {
          const next = new Category.Category(patched(category, input));
          yield* Effect.forEach(
            Option.toArray(input.parentId ?? Option.none()),
            (parentId) => checkParent(id, parentId),
            { concurrency: 1 },
          );

          return next;
        }),
      );
    }),
  };
};

/** What `Categories` calls. */
export const categories = Effect.map(dependencies, serviceOf);
