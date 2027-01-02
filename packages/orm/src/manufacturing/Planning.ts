/**
 * Planning runs, forecasts and lot sizes that are kept in the host's database:
 * Postgres, SQLite or Cloudflare D1. It provides core's
 * `manufacturing/Planning`, `manufacturing/Forecasts` and
 * `manufacturing/LotSizes`, apart from the rest of manufacturing because they
 * need inventory, and with tables of their own so that only a host that plans
 * has them.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import type * as Extension from "@thomasfosterau/effect-biz/Extension";
import type * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import type * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import type * as ReplenishmentRules from "@thomasfosterau/effect-biz/inventory/ReplenishmentRules";
import type * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import type * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import type * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as Forecasts from "@thomasfosterau/effect-biz/manufacturing/Forecasts";
import * as LotSizes from "@thomasfosterau/effect-biz/manufacturing/LotSizes";
import * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";
import type * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { LookUp } from "../LookUp.js";
import type * as Migrator from "../sql/Migrator.js";
import { planningLookUp } from "./internal/planLookUp.js";
import { forecasts } from "./internal/forecasts.js";
import { lotSizes } from "./internal/lotSizes.js";
import { module as tables } from "./internal/planStores.js";
import { planning } from "./internal/planning.js";
import type * as Manufacturing from "./Manufacturing.js";

/** What planning provides. */
export type Services = Planning.Planning | Forecasts.Forecasts | LotSizes.LotSizes;

/** What the rest of manufacturing needs, inventory, and the work orders that a plan is applied to. */
export type Dependencies =
  | Exclude<Manufacturing.Dependencies, ProductCosts.ProductCosts | Extension.ExtensionRegistry>
  | Arrivals.Arrivals
  | ReplenishmentRules.ReplenishmentRules
  | Reservations.Reservations
  | Stock.Stock
  | SupplierProducts.SupplierProducts
  | Warehouses.Warehouses
  | WorkOrders.WorkOrders;

/**
 * What planning asks of others, as the system principal `Planning.NAME` of
 * core's module. Allow it with `LookUp.policies`.
 */
export const lookUp: LookUp = planningLookUp;

/** The tables of planning, for `Migrator.run`: list it with `Manufacturing.module`, whose tables a run reads. */
export const module: Migrator.Module = tables;

/**
 * The services, over the tables of {@link module} and `Manufacturing.module`.
 *
 * What {@link lookUp} says has to be allowed, or a run is `Unavailable`. A run
 * reads before it writes, and holds nothing meanwhile: stock that moves while
 * it reads is put right by the next run.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as Inventory from "@thomasfosterau/effect-biz-orm/inventory/Inventory";
 * import * as Planning from "@thomasfosterau/effect-biz-orm/manufacturing/Planning";
 * import * as WorkOrders from "@thomasfosterau/effect-biz-orm/manufacturing/WorkOrders";
 *
 * // Give it what the modules need: the database, the catalogue and the rest.
 * export const layer = Planning.layer.pipe(
 *   Layer.provideMerge(WorkOrders.layer),
 *   Layer.provideMerge(Inventory.layer),
 * );
 *
 * console.log(Planning.module.name, Layer.isLayer(layer)); // "manufacturing-planning" true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.mergeAll(
  Layer.effect(Planning.Planning, Effect.flatMap(planning, Planning.make)),
  Layer.effect(Forecasts.Forecasts, Effect.flatMap(forecasts, Forecasts.make)),
  Layer.effect(LotSizes.LotSizes, Effect.flatMap(lotSizes, LotSizes.make)),
);
