/**
 * The category service: arranging a tenant's products in a tree.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./CategoryEvent`) in
 * one unit of work.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Parties from "@thomasfosterau/effect-biz-party/Parties";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Category from "./Category.js";
import * as CategoryEvent from "./CategoryEvent.js";
import * as CategoryRepository from "./CategoryRepository.js";
import { violation } from "./internal/products.js";
import { treeIn } from "./internal/reads.js";
import {
  type Crud,
  crud,
  patched,
  toolkit,
  validated,
  type Verb,
  verbs,
} from "./internal/service.js";

/** The actions this service authorises, on `Category::"<id>"` or `Category::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"category", Verb> = Authorization.catalogue({
  resource: "category",
  entityType: Category.ENTITY,
  verbs,
});

/** The category service's shape. */
export interface Service extends Crud<Category.Category, Category.CategoryId> {
  /** Creates a category, within another or at the top. */
  readonly create: (
    input: Category.CreateInput,
  ) => Effect.Effect<
    Category.Category,
    Exclude<Parties.CommandError, BizError.InvalidTransition>,
    Parties.CallContext
  >;
  /** Renames the category, or moves it and all it holds. Into itself, or into one within it, is `catalogue.category-cycle`. */
  readonly update: (
    id: Category.CategoryId,
    input: Category.UpdateInput,
    version?: number,
  ) => Effect.Effect<
    Category.Category,
    Parties.CommandError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
}

/**
 * The category service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Categories extends Context.Service<Categories, Service>()(
  "@effect-biz-catalogue/Categories/Categories",
) {}

const dependencies = Effect.all(
  {
    repository: Effect.service(CategoryRepository.CategoryRepository),
    tools: toolkit,
  },
  { concurrency: 1 },
);

const serviceOf = ({ repository, tools }: Effect.Success<typeof dependencies>): Service => {
  const { authorize, transact, insert, change, generate, ...common } = crud(tools, {
    entity: Category.ENTITY,
    actions,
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
    return Arr.contains(path, id)
      ? yield* violation("category-cycle", "A category cannot be within itself")
      : path;
  });

  return {
    ...common,
    create: Effect.fn("Categories.create")(function* (raw) {
      const input = yield* validated(Category.CreateInput, raw);
      yield* authorize("create", "*");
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
    update: Effect.fn("Categories.update")(function* (id, raw, version) {
      const input = yield* validated(Category.UpdateInput, raw);
      yield* authorize("update", id);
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

/**
 * The {@link Categories} service.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as Categories from "@thomasfosterau/effect-biz-catalogue/Categories";
 * import * as CategoryRepository from "@thomasfosterau/effect-biz-catalogue/CategoryRepository";
 *
 * const program = Effect.gen(function* () {
 *   const categories = yield* Categories.Categories;
 *   const clothing = yield* categories.create({ name: "Clothing" });
 *   yield* categories.create({ name: "Shirts", parentId: clothing.id });
 *   const { items } = yield* categories.find({ sort: [{ field: "name" }] });
 *   return items.map(({ name }) => name);
 * });
 *
 * const layer = Categories.layer.pipe(
 *   Layer.provide([
 *     CategoryRepository.layerMemory,
 *     UnitOfWork.layerMemory,
 *     EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
 *     Authorization.layerPermissive, // allows everything: give your own policies instead
 *   ]),
 *   Layer.provide(Id.layer),
 * );
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Authorization.withActor(),
 *     Auth.System.provide("example"),
 *   ),
 * ).then(console.log); // ["Clothing", "Shirts"]
 * ```
 */
export const layer: Layer.Layer<
  Categories,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Categories, Effect.map(dependencies, serviceOf));
