/**
 * Inventory that is kept in the host's database: Postgres, SQLite or
 * Cloudflare D1. It provides the services of
 * `@thomasfosterau/effect-biz/inventory`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import type * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import { inventoryLookUp } from "./internal/lookUp.js";
import type { LookUp } from "../LookUp.js";
import type * as Auth from "@thomasfosterau/effect-auth";
import type * as Address from "@thomasfosterau/effect-biz/Address";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import * as Adjustments from "@thomasfosterau/effect-biz/inventory/Adjustments";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import type * as Carriers from "@thomasfosterau/effect-biz/inventory/Carriers";
import * as InventorySettings from "@thomasfosterau/effect-biz/inventory/InventorySettings";
import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import * as Lots from "@thomasfosterau/effect-biz/inventory/Lots";
import * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
import * as ReplenishmentRules from "@thomasfosterau/effect-biz/inventory/ReplenishmentRules";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as Shipments from "@thomasfosterau/effect-biz/inventory/Shipments";
import type * as ShippingAddresses from "@thomasfosterau/effect-biz/inventory/ShippingAddresses";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as Stocktakes from "@thomasfosterau/effect-biz/inventory/Stocktakes";
import * as Transfers from "@thomasfosterau/effect-biz/inventory/Transfers";
import * as Valuations from "@thomasfosterau/effect-biz/inventory/Valuations";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as Withdrawals from "@thomasfosterau/effect-biz/inventory/Withdrawals";
import type * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import type * as Dialect from "../sql/Dialect.js";
import type * as Migrator from "../sql/Migrator.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import { adjustments } from "./internal/adjustments.js";
import { arrivals } from "./internal/arrivals.js";
import { locations } from "./internal/locations.js";
import { lots } from "./internal/lots.js";
import { receipts } from "./internal/receipts.js";
import { replenishmentRules } from "./internal/replenishmentRules.js";
import { reservations } from "./internal/reservations.js";
import { settings } from "./internal/settings.js";
import { shipments } from "./internal/shipments.js";
import { stock } from "./internal/stock.js";
import { stocktakes } from "./internal/stocktakes.js";
import { InventoryStores } from "./internal/stores.js";
import * as Internal from "./internal/tables.js";
import { transfers } from "./internal/transfers.js";
import { valuations } from "./internal/valuations.js";
import { warehouses } from "./internal/warehouses.js";
import { withdrawals } from "./internal/withdrawals.js";

/** The services of inventory. */
export type Services =
  | Adjustments.Adjustments
  | Arrivals.Arrivals
  | InventorySettings.InventorySettings
  | Locations.Locations
  | Lots.Lots
  | Receipts.Receipts
  | ReplenishmentRules.ReplenishmentRules
  | Reservations.Reservations
  | Shipments.Shipments
  | Stock.Stock
  | Stocktakes.Stocktakes
  | Transfers.Transfers
  | Valuations.Valuations
  | Warehouses.Warehouses
  | Withdrawals.Withdrawals;

/** The database, and what inventory asks the host for. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | UnitOfWork.UnitOfWork
  | Address.AddressFormats
  | Approvals.Approvals
  | Auth.Authorizer.Authorizer
  | Carriers.Carriers
  | Company.CompanyRepository
  | EventRecorder.EventRecorder
  | ExchangeRate.ExchangeRates
  | Id.IdGenerator
  | NumberSequence.NumberSequences
  | ShippingAddresses.ShippingAddresses
  | Products.Products
  | Units.Units;

/** What the module asks of others. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = inventoryLookUp;

/**
 * The tables of inventory, for `Migrator.run`: list it with
 * `Foundation.module`.
 */
export const module: Migrator.Module = Internal.module;

/**
 * The services of inventory, over the tables of {@link module}.
 *
 * It numbers each kind of document by the company's `NumberSequence` for it,
 * one in each unit of work. The subscribers that join it to the other
 * modules are in `./InventorySubscriber`, `./SalesLink` and `./PurchasingLink`.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Inventory from "@thomasfosterau/effect-biz-orm/inventory/Inventory";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses inventory.
 * export const migrate = Migrator.run([Foundation.module, Inventory.module]);
 *
 * console.log(Inventory.module.name, Layer.isLayer(Inventory.layer), Effect.isEffect(migrate));
 * // "inventory" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.mergeAll(
  Layer.effect(Adjustments.Adjustments, Effect.flatMap(adjustments, Adjustments.make)),
  Layer.effect(Arrivals.Arrivals, Effect.flatMap(arrivals, Arrivals.make)),
  Layer.effect(
    InventorySettings.InventorySettings,
    Effect.flatMap(settings, InventorySettings.make),
  ),
  Layer.effect(Locations.Locations, Effect.flatMap(locations, Locations.make)),
  Layer.effect(Lots.Lots, Effect.flatMap(lots, Lots.make)),
  Layer.effect(Receipts.Receipts, Effect.flatMap(receipts, Receipts.make)),
  Layer.effect(
    ReplenishmentRules.ReplenishmentRules,
    Effect.flatMap(replenishmentRules, ReplenishmentRules.make),
  ),
  Layer.effect(Reservations.Reservations, Effect.flatMap(reservations, Reservations.make)),
  Layer.effect(Shipments.Shipments, Effect.flatMap(shipments, Shipments.make)),
  Layer.effect(Stock.Stock, Effect.flatMap(stock, Stock.make)),
  Layer.effect(Stocktakes.Stocktakes, Effect.flatMap(stocktakes, Stocktakes.make)),
  Layer.effect(Transfers.Transfers, Effect.flatMap(transfers, Transfers.make)),
  Layer.effect(Valuations.Valuations, Effect.flatMap(valuations, Valuations.make)),
  Layer.effect(Warehouses.Warehouses, Effect.flatMap(warehouses, Warehouses.make)),
  Layer.effect(Withdrawals.Withdrawals, Effect.flatMap(withdrawals, Withdrawals.make)),
).pipe(Layer.provide(InventoryStores.layer));
