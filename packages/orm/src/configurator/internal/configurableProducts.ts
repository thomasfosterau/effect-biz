/** What `ConfigurableProducts` does, over the store. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as ConfigurableProduct from "@thomasfosterau/effect-biz/configurator/ConfigurableProduct";
import * as ConfigurableProductEvent from "@thomasfosterau/effect-biz/configurator/ConfigurableProductEvent";
import type * as ConfigurableProducts from "@thomasfosterau/effect-biz/configurator/ConfigurableProducts";
import {
  lifecycle,
  lifecycleTools,
  patched,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { others } from "./others.js";
import { ConfiguratorStores } from "./stores.js";

const violation = (code: string, reason: string) =>
  new BizError.BusinessRuleViolation({
    code: `configurator.${code}`,
    reason,
    details: Option.none(),
  });

/** What `ConfigurableProducts` calls. */
export const configurableProducts = Effect.fnUntraced(function* () {
  const { products: repository } = yield* ConfiguratorStores;
  const { products, checkUnit, workCentre } = yield* others();
  const { transact, insert, change, generate, ...common } = lifecycle(yield* lifecycleTools, {
    entity: ConfigurableProduct.ENTITY,
    repository,
    events: ConfigurableProductEvent,
    payload: ConfigurableProductEvent.payloadOf,
  });

  /** Refuses one that does not hang together, or that names what there is none of. */
  const verify = Effect.fnUntraced(function* (next: ConfigurableProduct.ConfigurableProduct) {
    yield* Effect.fromResult(ConfigurableProduct.check(next));
    const product = yield* products.get(next.productId);
    yield* refuseIf(product.kind === "kit", () =>
      violation("kit", `${product.name} is a kit, whose components are chosen instead`),
    );
    const components = ConfigurableProduct.componentsOf(next);
    const isMade = components.length + next.operations.length > 0;
    yield* refuseIf(isMade && !product.isManufacturable, () =>
      violation("not-manufacturable", `${product.name} is not something the business makes`),
    );
    const found = yield* products.ofVariants(
      Array.dedupe(Array.map(components, ({ variantId }) => variantId)),
    );
    yield* Effect.forEach(
      Array.dedupeWith(
        components,
        (one, other) => one.variantId === other.variantId && one.unit === other.unit,
      ),
      ({ variantId, unit }) =>
        Effect.flatMap(
          Effect.fromOption(
            Array.findFirst(found, (each) => Option.isSome(Product.variantOf(each, variantId))),
            () => new BizError.NotFound({ entity: "Variant", id: variantId }),
          ),
          (component) => checkUnit(unit, component),
        ),
      { concurrency: 1, discard: true },
    );
    yield* Effect.forEach(
      Array.dedupe(Array.map(next.operations, ({ workCentreId }) => workCentreId)),
      (id) =>
        Effect.flatMap(workCentre(id), (centre) =>
          refuseIf(centre.companyId !== next.companyId || Audit.isArchived(centre), () =>
            violation("work-centre", `The company has no work centre ${centre.code} in use`),
          ),
        ),
      { concurrency: 1, discard: true },
    );
  });

  const implementation: ConfigurableProducts.Implementation = {
    ...common,
    create: Effect.fnUntraced(function* ({ productId, ...input }) {
      const companyId = yield* Tenancy.currentCompany;
      const next = new ConfigurableProduct.ConfigurableProduct({
        rules: [],
        effects: {},
        operations: [],
        ...input,
        id: yield* generate(ConfigurableProduct.ConfigurableProductId),
        companyId,
        productId,
        skuPrefix: Option.fromUndefinedOr(input.skuPrefix),
        audit: yield* Audit.created,
      });
      return yield* transact(
        Effect.gen(function* () {
          const { items } = yield* repository.find(
            { eq: { companyId, productId }, archived: "include" },
            { limit: 1 },
          );
          yield* refuseIf(
            Array.isReadonlyArrayNonEmpty(items),
            () =>
              new BizError.AlreadyExists({ entity: ConfigurableProduct.ENTITY, key: productId }),
          );
          yield* verify(next);

          return yield* insert(next);
        }),
      );
    }),
    update: (id, input, version) =>
      change(id, Option.fromUndefinedOr(version), (current) => {
        const next = new ConfigurableProduct.ConfigurableProduct(patched(current, input));
        return Effect.as(verify(next), next);
      }),
  };

  return implementation;
});
