/**
 * Work orders that are kept in the host's database: Postgres, SQLite or
 * Cloudflare D1. It provides core's `manufacturing/WorkOrders`, apart from the
 * rest of manufacturing because it needs inventory.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import type * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import type * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import type * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import type * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CatalogueStores } from "../catalogue/internal/stores.js";
import { workOrders } from "./internal/workOrders.js";
import type * as Manufacturing from "./Manufacturing.js";

/** What the rest of manufacturing needs, and inventory. */
export type Dependencies =
  | Manufacturing.Dependencies
  | Arrivals.Arrivals
  | NumberSequence.NumberSequences
  | Reservations.Reservations
  | Stock.Stock
  | Warehouses.Warehouses;

/**
 * The service, over the tables of `Manufacturing.module`.
 *
 * Each company numbers its orders by its `NumberSequence` for
 * `WorkOrder.documentType`, one in each unit of work. Inventory is asked as
 * the system principal `WorkOrders.NAME` of core's module: a request that the
 * host's policies don't allow it is `Unavailable`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as Inventory from "@thomasfosterau/effect-biz-orm/inventory/Inventory";
 * import * as Manufacturing from "@thomasfosterau/effect-biz-orm/manufacturing/Manufacturing";
 * import * as WorkOrders from "@thomasfosterau/effect-biz-orm/manufacturing/WorkOrders";
 *
 * // Give it what the two modules need: the database, the catalogue and the rest.
 * export const layer = Layer.merge(Manufacturing.layer, WorkOrders.layer).pipe(
 *   Layer.provideMerge(Inventory.layer),
 * );
 *
 * console.log(Layer.isLayer(layer)); // true
 * ```
 */
export const layer: Layer.Layer<WorkOrders.WorkOrders, never, Dependencies> = Layer.effect(
  WorkOrders.WorkOrders,
  Effect.flatMap(workOrders, WorkOrders.make),
).pipe(Layer.provide(CatalogueStores.layer));
