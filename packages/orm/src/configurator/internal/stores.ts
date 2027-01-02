/** The repositories of the configurator: they check no policy or rule and record no event. */

import * as ConfigurableProduct from "@thomasfosterau/effect-biz/configurator/ConfigurableProduct";
import * as Configuration from "@thomasfosterau/effect-biz/configurator/Configuration";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Repository from "../../Repository.js";
import { tables } from "./tables.js";

const make = Effect.fnUntraced(function* () {
  const declared = yield* tables;

  return {
    products: yield* Repository.make({
      table: declared.configurableProducts,
      entity: Entity.make(ConfigurableProduct.ENTITY, ConfigurableProduct.ConfigurableProduct),
      filterable: { companyId: "id", productId: "id" },
    }),
    configurations: yield* Repository.make({
      table: declared.configurations,
      entity: Entity.make(Configuration.ENTITY, Configuration.Configuration),
      filterable: {
        companyId: "id",
        configurableProductId: "id",
        productId: "id",
        variantId: "id",
        hash: "text",
      },
      searchable: ["description"],
    }),
  };
});

type Repositories = Effect.Success<ReturnType<typeof make>>;

/** The repositories of the configurator over the host's database, by what they keep. */
export class ConfiguratorStores extends Context.Service<ConfiguratorStores, Repositories>()(
  "@effect-biz/orm/configurator/internal/stores/ConfiguratorStores",
) {
  /** All of them, made once for whatever shares this layer. */
  static readonly layer = Layer.effect(ConfiguratorStores, make());

  /** Gives them to an effect that is not a layer. */
  static readonly provide = Effect.provideServiceEffect(ConfiguratorStores, make());
}

/** What the host gives once an effect that asks for `R` has the stores. */
export type WithoutStores<R> =
  | Exclude<R, ConfiguratorStores>
  | Layer.Services<typeof ConfiguratorStores.layer>;
