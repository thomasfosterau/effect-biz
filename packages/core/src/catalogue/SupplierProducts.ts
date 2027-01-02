/**
 * The service for suppliers' terms: who supplies each product, and what they
 * would sell of it on a day.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event
 * (`./SupplierProductEvent`) in one unit of work.
 *
 * See {@link SupplierProducts} for an example.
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
import { authorizing, validated } from "../internal/service.js";
import { type Crud, guarded, type Verb, verbs } from "../internal/crud.js";
import * as Product from "./Product.js";
import * as SupplierProduct from "./SupplierProduct.js";

/** The actions this service authorises, on `SupplierProduct::"<id>"` or `SupplierProduct::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"supplier-product", Verb> = Authorization.catalogue({
  resource: "supplier-product",
  entityType: SupplierProduct.ENTITY,
  verbs,
});

/** What entering or changing a supplier's terms fails with. */
export type ChangeError = Parties.CommandError | BizError.BusinessRuleViolation;

/** The shape of the service for suppliers' terms: `find({ eq: { supplierId } })` for all a supplier sells. */
export interface Service extends Crud<
  SupplierProduct.SupplierProduct,
  SupplierProduct.SupplierProductId
> {
  /**
   * Enters a supplier's terms for a variant. One may have several for a
   * variant, such as by the box and by the pallet. A supplier that was merged
   * is the party it became.
   */
  readonly create: (
    input: SupplierProduct.CreateInput,
  ) => Effect.Effect<
    SupplierProduct.SupplierProduct,
    Exclude<ChangeError, BizError.InvalidTransition>,
    Parties.CallContext
  >;
  /** Changes the terms given. */
  readonly update: (
    id: SupplierProduct.SupplierProductId,
    input: SupplierProduct.UpdateInput,
    version?: number,
  ) => Effect.Effect<SupplierProduct.SupplierProduct, ChangeError, Parties.CallContext>;
  /** Everybody's terms for a variant, those to turn to first at the head. */
  readonly forVariant: (
    variantId: Product.VariantId,
  ) => Effect.Effect<
    ReadonlyArray<SupplierProduct.SupplierProduct>,
    BizError.Forbidden | BizError.Unavailable,
    Parties.CallContext
  >;
  /**
   * What each supplier with a price would sell to meet a request, the one to
   * turn to at the head. A product that is not active, or not to be bought,
   * is `catalogue.not-purchasable`.
   */
  readonly offers: (
    request: SupplierProduct.OfferRequest,
  ) => Effect.Effect<
    ReadonlyArray<SupplierProduct.Offer>,
    | BizError.Forbidden
    | BizError.Unavailable
    | BizError.ValidationError
    | BizError.NotFound
    | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
}

/**
 * The service for suppliers' terms.
 *
 * @example
 * ```ts
 * import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
 *
 * console.log(SupplierProducts.actions.action("create")); // "supplier-product:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class SupplierProducts extends Context.Service<SupplierProducts, Service>()(
  "@effect-biz/catalogue/SupplierProducts/SupplierProducts",
) {}

/** What a provider writes of {@link SupplierProducts}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      ...guarded("SupplierProducts", authorize, provider),
      create: Effect.fn("SupplierProducts.create")(function* (raw) {
        const input = yield* validated(SupplierProduct.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("SupplierProducts.update")(function* (id, raw, version) {
        const input = yield* validated(SupplierProduct.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      forVariant: Effect.fn("SupplierProducts.forVariant")(function* (variantId) {
        yield* authorize("list", "*");
        return yield* provider.forVariant(variantId);
      }),
      offers: Effect.fn("SupplierProducts.offers")(function* (raw) {
        const request = yield* validated(SupplierProduct.OfferRequest, raw);
        yield* authorize("list", "*");
        return yield* provider.offers(request);
      }),
    };
  });
