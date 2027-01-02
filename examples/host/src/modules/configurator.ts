import * as ConfiguratorStorage from "@thomasfosterau/effect-biz-orm/configurator/Configurator";
import * as ConfigurableProductEvent from "@thomasfosterau/effect-biz/configurator/ConfigurableProductEvent";
import * as ConfigurableProducts from "@thomasfosterau/effect-biz/configurator/ConfigurableProducts";
import * as ConfigurationEvent from "@thomasfosterau/effect-biz/configurator/ConfigurationEvent";
import * as Configurator from "@thomasfosterau/effect-biz/configurator/Configurator";
import * as Array from "effect/Array";
import * as Module from "./Module.ts";

/** What staff do every day. */
const daily = [ConfigurableProducts.actions, Configurator.actions];

export const configurator = Module.make({
  catalogues: daily,
  staff: Module.every(daily),
  systems: [ConfiguratorStorage.lookUp],
  trail: Array.appendAll(ConfigurableProductEvent.auditTrail, ConfigurationEvent.auditTrail),
});
