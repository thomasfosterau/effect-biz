/**
 * Makes assets of stock, in the host's database: Postgres, SQLite or
 * Cloudflare D1. It provides core's `assets/Acquisitions`, apart from the
 * register because it needs inventory to keep stock.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Acquisitions from "@thomasfosterau/effect-biz/assets/Acquisitions";
import type * as Withdrawals from "@thomasfosterau/effect-biz/inventory/Withdrawals";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { LookUp } from "../LookUp.js";
import type * as Assets from "./Assets.js";
import { acquisitions } from "./internal/acquisitions.js";
import { capitalising } from "./internal/lookUp.js";
import { AssetStores } from "./internal/stores.js";

/** What the register needs, and what takes goods out of stock. */
export type Dependencies = Assets.Dependencies | Withdrawals.Withdrawals;

/** What it asks of inventory. Allow it with `LookUp.policies`, beside `Assets.lookUp`. */
export const lookUp: LookUp = capitalising;

/**
 * The service, over the tables of `Assets.module`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as Acquisitions from "@thomasfosterau/effect-biz-orm/assets/Acquisitions";
 * import * as Assets from "@thomasfosterau/effect-biz-orm/assets/Assets";
 * import * as Inventory from "@thomasfosterau/effect-biz-orm/inventory/Inventory";
 *
 * // Give it what the modules need: hr, the database and the rest.
 * export const layer = Layer.merge(Assets.layer, Acquisitions.layer).pipe(
 *   Layer.provideMerge(Inventory.layer),
 * );
 *
 * console.log(Layer.isLayer(layer)); // true
 * ```
 */
export const layer: Layer.Layer<Acquisitions.Acquisitions, never, Dependencies> = Layer.effect(
  Acquisitions.Acquisitions,
  Effect.flatMap(acquisitions, Acquisitions.make),
).pipe(Layer.provide(AssetStores.layer));
