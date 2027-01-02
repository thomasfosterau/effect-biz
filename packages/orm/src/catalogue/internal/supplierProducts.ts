/** What `SupplierProducts` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as SupplierProduct from "@thomasfosterau/effect-biz/catalogue/SupplierProduct";
import * as SupplierProductEvent from "@thomasfosterau/effect-biz/catalogue/SupplierProductEvent";
import * as Unit from "@thomasfosterau/effect-biz/catalogue/Unit";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import {
  lifecycle,
  lifecycleTools,
  patched,
  everyPage,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import { violation } from "@thomasfosterau/effect-biz/catalogue/ProviderInternal";
import { survivorOf } from "../../party/internal/reads.js";
import { PartyStores } from "../../party/internal/stores.js";
import { productsOf, unitsIn } from "./reads.js";
import { CatalogueStores } from "./stores.js";

const dependencies = Effect.all(
  {
    terms: CatalogueStores.from("supplierProducts"),
    products: CatalogueStores.from("products"),
    parties: PartyStores.from("parties"),
    units: CatalogueStores.from("units"),
    tools: lifecycleTools,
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
}: Effect.Success<typeof dependencies>): SupplierProducts.Implementation => {
  const { transact, insert, change, generate, ...common } = lifecycle(tools, {
    entity: SupplierProduct.ENTITY,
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
      Effect.map((found) => Array.sort(found, SupplierProduct.Rank)),
    );

  return {
    ...common,
    create: Effect.fnUntraced(function* (input) {
      const id = yield* generate(SupplierProduct.SupplierProductId);
      return yield* transact(
        Effect.gen(function* () {
          const product = yield* productOf(input.variantId);
          const supplier = yield* survivorOf(parties, input.supplierId);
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
    update: Effect.fnUntraced(function* (id, input, version) {
      return yield* change(id, given(version), (current) =>
        Effect.flatMap(products.get(current.productId), (product) =>
          checked(new SupplierProduct.SupplierProduct(patched(current, input)), product),
        ),
      );
    }),
    forVariant: Effect.fnUntraced(function* (variantId) {
      return yield* ranked(variantId);
    }),
    offers: Effect.fnUntraced(function* (request) {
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

      return Array.getSomes(offers);
    }),
  };
};

/** What `SupplierProducts` calls. */
export const supplierProducts = Effect.map(dependencies, serviceOf);
