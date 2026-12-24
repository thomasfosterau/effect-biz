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

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Parties from "@thomasfosterau/effect-biz-party/Parties";
import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { violation } from "./internal/products.js";
import { productsOf, unitsIn } from "./internal/reads.js";
import {
  type Crud,
  crud,
  everyPage,
  patched,
  toolkit,
  validated,
  type Verb,
  verbs,
} from "./internal/service.js";
import type * as Product from "./Product.js";
import * as ProductRepository from "./ProductRepository.js";
import * as SupplierProduct from "./SupplierProduct.js";
import * as SupplierProductEvent from "./SupplierProductEvent.js";
import * as SupplierProductRepository from "./SupplierProductRepository.js";
import * as Unit from "./Unit.js";
import * as UnitRepository from "./UnitRepository.js";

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

const dependencies = Effect.all(
  {
    terms: Effect.service(SupplierProductRepository.SupplierProductRepository),
    products: Effect.service(ProductRepository.ProductRepository),
    parties: Effect.service(PartyRepository.PartyRepository),
    units: Effect.service(UnitRepository.UnitRepository),
    tools: toolkit,
  },
  { concurrency: 1 },
);

const given = Option.fromUndefinedOr;

const serviceOf = ({
  terms,
  products,
  parties,
  units,
  tools,
}: Effect.Success<typeof dependencies>): Service => {
  const { authorize, transact, insert, change, generate, ...common } = crud(tools, {
    entity: SupplierProduct.ENTITY,
    actions,
    repository: terms,
    events: SupplierProductEvent,
    payload: ({ id, supplierId, variantId }: SupplierProduct.SupplierProduct) => ({
      supplierProductId: id,
      supplierId,
      variantId,
    }),
  });

  const productOf = (variantId: Product.VariantId) =>
    Effect.flatMap(productsOf(products, [variantId]), (found) =>
      Effect.fromOption(
        HashMap.get(found, variantId),
        () => new BizError.NotFound({ entity: "Variant", id: variantId }),
      ),
    );

  /** Refuses a unit nothing converts the product to. */
  const checked = Effect.fnUntraced(function* (
    next: SupplierProduct.SupplierProduct,
    product: Product.Product,
  ) {
    const known = yield* unitsIn(units);
    yield* Effect.fromResult(Unit.definitionOf(known, next.unit));
    if (next.unit === product.baseUnit && Option.isSome(next.contents)) {
      return yield* BizError.invalid(["contents"], "The base unit holds one of itself");
    }
    yield* Effect.fromOption(
      Unit.ratio(known, next.unit, product.baseUnit, SupplierProduct.packagingOf(next, product)),
      () => Unit.undefinedConversion(next.unit, product.baseUnit),
    );
    return next;
  });

  const ranked = (variantId: Product.VariantId) =>
    everyPage((request) => terms.find({ eq: { variantId } }, request)).pipe(
      Effect.catchTag("ValidationError", Effect.die),
      Effect.map((found) => Arr.sort(found, SupplierProduct.Rank)),
    );

  return {
    ...common,
    create: Effect.fn("SupplierProducts.create")(function* (raw) {
      const input = yield* validated(SupplierProduct.CreateInput, raw);
      yield* authorize("create", "*");
      const id = yield* generate(SupplierProduct.SupplierProductId);
      return yield* transact(
        Effect.gen(function* () {
          const product = yield* productOf(input.variantId);
          const supplier = yield* PartyRepository.survivorOf(parties, input.supplierId);
          const next = new SupplierProduct.SupplierProduct({
            id,
            supplierId: supplier.id,
            productId: product.id,
            variantId: input.variantId,
            supplierSku: given(input.supplierSku),
            description: given(input.description),
            unit: input.unit ?? Option.getOrElse(product.purchaseUnit, () => product.baseUnit),
            contents: given(input.contents),
            minimumQuantity: given(input.minimumQuantity),
            multiple: given(input.multiple),
            leadTimeDays: given(input.leadTimeDays),
            prices: input.prices ?? [],
            lastPrice: Option.none(),
            isPreferred: input.isPreferred ?? false,
            priority: input.priority ?? 0,
            audit: yield* Audit.created,
          });
          return yield* insert(yield* checked(next, product));
        }),
      );
    }),
    update: Effect.fn("SupplierProducts.update")(function* (id, raw, version) {
      const input = yield* validated(SupplierProduct.UpdateInput, raw);
      yield* authorize("update", id);
      return yield* change(id, given(version), (current) =>
        Effect.flatMap(products.get(current.productId), (product) =>
          checked(new SupplierProduct.SupplierProduct(patched(current, input)), product),
        ),
      );
    }),
    forVariant: Effect.fn("SupplierProducts.forVariant")(function* (variantId) {
      yield* authorize("list", "*");
      return yield* ranked(variantId);
    }),
    offers: Effect.fn("SupplierProducts.offers")(function* (raw) {
      const request = yield* validated(SupplierProduct.OfferRequest, raw);
      yield* authorize("list", "*");
      const product = yield* productOf(request.variantId);
      if (product.status !== "active" || !product.isPurchasable) {
        return yield* violation("not-purchasable", "The product is not to be bought", {
          productId: product.id,
        });
      }
      const known = yield* unitsIn(units);
      const offers = yield* Effect.forEach(
        yield* ranked(request.variantId),
        (each) => Effect.fromResult(SupplierProduct.offerOf(each, product, known, request)),
        { concurrency: 1 },
      );
      return Arr.getSomes(offers);
    }),
  };
};

/**
 * The service for suppliers' terms.
 *
 * @example
 * ```ts
 * import * as SupplierProducts from "@thomasfosterau/effect-biz-catalogue/SupplierProducts";
 *
 * console.log(SupplierProducts.actions.action("create")); // "supplier-product:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class SupplierProducts extends Context.Service<SupplierProducts, Service>()(
  "@effect-biz-catalogue/SupplierProducts/SupplierProducts",
) {}

/** The {@link SupplierProducts} service. */
export const layer: Layer.Layer<
  SupplierProducts,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(SupplierProducts, Effect.map(dependencies, serviceOf));
