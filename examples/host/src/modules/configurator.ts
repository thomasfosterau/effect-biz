import * as ConfiguratorStorage from "@thomasfosterau/effect-biz-orm/configurator/Configurator";
import * as SalesLink from "@thomasfosterau/effect-biz-orm/configurator/SalesLink";
import * as ConfigurableProductEvent from "@thomasfosterau/effect-biz/configurator/ConfigurableProductEvent";
import * as ConfigurableProducts from "@thomasfosterau/effect-biz/configurator/ConfigurableProducts";
import * as ConfigurationEvent from "@thomasfosterau/effect-biz/configurator/ConfigurationEvent";
import * as Configurator from "@thomasfosterau/effect-biz/configurator/Configurator";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Module from "./Module.ts";

/** What staff do every day. */
const daily = [ConfigurableProducts.actions, Configurator.actions];

export const configurator = Module.make({
  catalogues: daily,
  staff: Module.every(daily),
  systems: [ConfiguratorStorage.lookUp, SalesLink.lookUp],
  trail: Array.appendAll(ConfigurableProductEvent.auditTrail, ConfigurationEvent.auditTrail),
  // What was configured and sold is planned, and staff release the work.
  subscribers: Effect.all([SalesLink.makeToOrder], { concurrency: 1 }),
});
