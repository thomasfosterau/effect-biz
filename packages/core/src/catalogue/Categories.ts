/**
 * The category service: arranging a tenant's products in a tree.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./CategoryEvent`) in
 * one unit of work.
 *
 * See {@link Categories} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Provider from "../Provider.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as Parties from "../party/Parties.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Category from "./Category.js";
import { authorizing, validated } from "../internal/service.js";
import { type Crud, guarded, type Verb, verbs } from "../internal/crud.js";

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
 * @example
 * ```ts
 * import * as Categories from "@thomasfosterau/effect-biz/catalogue/Categories";
 *
 * console.log(Categories.actions.action("create")); // "category:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Categories extends Context.Service<Categories, Service>()(
  "@effect-biz/catalogue/Categories/Categories",
) {}

/** What a provider writes of {@link Categories}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      ...guarded("Categories", authorize, provider),
      create: Effect.fn("Categories.create")(function* (raw) {
        const input = yield* validated(Category.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Categories.update")(function* (id, raw, version) {
        const input = yield* validated(Category.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
    };
  });
