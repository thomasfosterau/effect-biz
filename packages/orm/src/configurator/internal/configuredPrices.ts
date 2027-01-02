/** What the options of configured variants add to their price, by the model of each as it is now. */

import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as ConfiguredPrices from "@thomasfosterau/effect-biz/catalogue/ConfiguredPrices";
import { Engine } from "@thomasfosterau/effect-biz/configurator/ProviderInternal";
import type * as Configuration from "@thomasfosterau/effect-biz/configurator/Configuration";
import type * as ConfigurableProduct from "@thomasfosterau/effect-biz/configurator/ConfigurableProduct";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { ConfiguratorStores } from "./stores.js";

/** What a configuration's options add, unless its product's model has changed so that it may not be made. */
const additionsOf = (
  model: ConfigurableProduct.ConfigurableProduct,
  { description, choices }: Configuration.Configuration,
) => {
  const resolved = Engine.resolve(model, choices);
  const recipe = Array.isReadonlyArrayNonEmpty(resolved.problems)
    ? Result.fail(resolved.problems)
    : Engine.recipeOf(model, resolved);
  return Result.mapBoth(recipe, {
    onSuccess: ({ additions }) => additions,
    onFailure: (problems) =>
      new BizError.BusinessRuleViolation({
        code: "configurator.no-longer-offered",
        reason: `${description}: ${Array.map(problems, ({ reason }) => reason).join("; ")}`,
        details: Option.none(),
      }),
  });
};

/** What `ConfiguredPrices` calls. */
export const configuredPrices = Effect.map(
  ConfiguratorStores,
  ({ products, configurations }): ConfiguredPrices.Service => ({
    additions: Effect.fnUntraced(function* (variantIds) {
      if (!Array.isReadonlyArrayNonEmpty(variantIds)) return HashMap.empty();
      const found = yield* everyPage((page) =>
        configurations.find({ in: { variantId: variantIds } }, page),
      ).pipe(Effect.catchTag("ValidationError", Effect.die));
      const models = yield* products.getMany(
        Array.dedupe(Array.map(found, ({ configurableProductId }) => configurableProductId)),
      );
      const known = yield* Effect.forEach(
        Array.flatMap(found, (each) =>
          Array.map(
            Array.filter(models, ({ id }) => id === each.configurableProductId),
            (model) => ({ model, each }),
          ),
        ),
        ({ model, each }) =>
          Effect.map(
            Effect.fromResult(additionsOf(model, each)),
            (additions) => [each.variantId, additions] as const,
          ),
        { concurrency: 1 },
      );

      return HashMap.fromIterable(known);
    }),
  }),
);
