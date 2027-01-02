/**
 * The product service: the commands that change a product and its variants,
 * and the queries that find them.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./ProductEvent`)
 * in one unit of work.
 *
 * See {@link Products} for an example.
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
import * as Product from "./Product.js";

/** The actions this service authorises, on `Product::"<id>"` or `Product::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"product", Verb> = Authorization.catalogue({
  resource: "product",
  entityType: Product.ENTITY,
  verbs,
});

/** What {@link Service.find} takes: a `ProductQuery`, and a whole branch of the category tree. */
export interface FindQuery extends Product.ProductQuery {
  /** Products in this category or any within it, in place of `categoryIds`. */
  readonly within?: Category.CategoryId;
}

/** What a command on a stored product fails with. */
export type ChangeError =
  | Parties.CommandError
  | BizError.AlreadyExists
  | BizError.BusinessRuleViolation;

/** The product service's shape. */
export interface Service extends Crud<Product.Product, Product.ProductId, FindQuery> {
  /**
   * Creates a product: a draft, unless it is to be active. With `axes` it has a variant for every
   * combination of their values; without, one variant with no options. A SKU
   * or barcode another product has is `AlreadyExists`.
   */
  readonly create: (
    input: Product.CreateInput,
  ) => Effect.Effect<
    Product.Product,
    Exclude<ChangeError, BizError.InvalidTransition>,
    Parties.CallContext
  >;
  /**
   * Changes the fields given. The base unit and the tracking are fixed once
   * inventory has any of it (`catalogue.stock-exists`).
   */
  readonly update: (
    id: Product.ProductId,
    input: Product.UpdateInput,
    version?: number,
  ) => Effect.Effect<Product.Product, ChangeError, Parties.CallContext>;
  /**
   * Sets what the variants differ in, and adds a variant for every
   * combination there is none of. Those it had keep their ids; one that is no
   * longer a combination is retired, not removed. Those that were configured stay as they are.
   */
  readonly generateVariants: (
    id: Product.ProductId,
    input: Product.GenerateInput,
    version?: number,
  ) => Effect.Effect<Product.Product, ChangeError, Parties.CallContext>;
  /**
   * Adds a variant that is made as it was configured, whatever the product's
   * axes: the last of its `variants`. What its options add to its price is
   * asked of `ConfiguredPrices`.
   */
  readonly addConfigured: (
    id: Product.ProductId,
    input: Product.ConfiguredInput,
    version?: number,
  ) => Effect.Effect<Product.Product, ChangeError, Parties.CallContext>;
  /** Changes one variant. */
  readonly updateVariant: (
    id: Product.ProductId,
    variantId: Product.VariantId,
    input: Product.VariantInput,
    version?: number,
  ) => Effect.Effect<Product.Product, ChangeError, Parties.CallContext>;
  /** Makes a draft or a discontinued product active. */
  readonly activate: (
    id: Product.ProductId,
    version?: number,
  ) => Effect.Effect<Product.Product, Parties.CommandError, Parties.CallContext>;
  /** Discontinues an active product: what there is of it may go, and no more is to come. */
  readonly discontinue: (
    id: Product.ProductId,
    version?: number,
  ) => Effect.Effect<Product.Product, Parties.CommandError, Parties.CallContext>;
}

/**
 * The product service.
 *
 * @example
 * ```ts
 * import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
 *
 * console.log(Products.actions.action("create")); // "product:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Products extends Context.Service<Products, Service>()(
  "@effect-biz/catalogue/Products/Products",
) {}

/** What a provider writes of {@link Products}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      ...guarded("Products", authorize, provider),
      create: Effect.fn("Products.create")(function* (raw) {
        const input = yield* validated(Product.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Products.update")(function* (id, raw, version) {
        const input = yield* validated(Product.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      generateVariants: Effect.fn("Products.generateVariants")(function* (id, raw, version) {
        const input = yield* validated(Product.GenerateInput, raw);
        yield* authorize("update", id);
        return yield* provider.generateVariants(id, input, version);
      }),
      addConfigured: Effect.fn("Products.addConfigured")(function* (id, raw, version) {
        const input = yield* validated(Product.ConfiguredInput, raw);
        yield* authorize("update", id);
        return yield* provider.addConfigured(id, input, version);
      }),
      updateVariant: Effect.fn("Products.updateVariant")(function* (id, variantId, raw, version) {
        const input = yield* validated(Product.VariantInput, raw);
        yield* authorize("update", id);
        return yield* provider.updateVariant(id, variantId, input, version);
      }),
      activate: Effect.fn("Products.activate")(function* (id, version) {
        yield* authorize("update", id);
        return yield* provider.activate(id, version);
      }),
      discontinue: Effect.fn("Products.discontinue")(function* (id, version) {
        yield* authorize("update", id);
        return yield* provider.discontinue(id, version);
      }),
    };
  });
