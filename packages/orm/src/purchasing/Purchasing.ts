/**
 * Purchasing that is kept in the host's database: Postgres, SQLite or
 * Cloudflare D1. It provides the services of
 * `@thomasfosterau/effect-biz/purchasing`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them, but for returns to suppliers, which
 * {@link layerReturns} adds.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import type * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import type * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import { purchasingLookUp } from "./internal/lookUp.js";
import type { LookUp } from "../LookUp.js";
import type * as Auth from "@thomasfosterau/effect-auth";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import type * as Extension from "@thomasfosterau/effect-biz/Extension";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import type * as Dialect from "../sql/Dialect.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Migrator from "../sql/Migrator.js";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
import * as PurchaseReturns from "@thomasfosterau/effect-biz/purchasing/PurchaseReturns";
import type * as ReturnedGoods from "@thomasfosterau/effect-biz/purchasing/ReturnedGoods";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import * as Replenishment from "@thomasfosterau/effect-biz/purchasing/Replenishment";
import * as RequestsForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestsForQuotation";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { purchaseOrders } from "./internal/purchaseOrders.js";
import { purchaseRequisitions } from "./internal/purchaseRequisitions.js";
import { purchaseReturns } from "./internal/purchaseReturns.js";
import { receiving } from "./internal/receiving.js";
import { replenishment } from "./internal/replenishment.js";
import { requestsForQuotation } from "./internal/requestsForQuotation.js";
import { PurchasingStores } from "./internal/stores.js";
import * as Internal from "./internal/tables.js";

/** The services of purchasing. */
export type Services =
  | PurchaseOrders.PurchaseOrders
  | PurchaseRequisitions.PurchaseRequisitions
  | Receiving.Receiving
  | Replenishment.Replenishment
  | RequestsForQuotation.RequestsForQuotation;

/** The database, and what purchasing asks the host for. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | UnitOfWork.UnitOfWork
  | Approvals.Approvals
  | Auth.Authorizer.Authorizer
  | Company.CompanyRepository
  | EventRecorder.EventRecorder
  | ExchangeRate.ExchangeRates
  | Extension.ExtensionRegistry
  | Id.IdGenerator
  | NumberSequence.NumberSequences
  | Parties.Parties
  | SupplierProducts.SupplierProducts
  | Profiles.Profiles
  | Products.Products
  | Units.Units;

/** What the module asks of others. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = purchasingLookUp;

/**
 * The tables of purchasing, for `Migrator.run`: list it with
 * `Foundation.module`.
 */
export const module: Migrator.Module = Internal.module;

/**
 * The services of purchasing, over the tables of {@link module}.
 *
 * It numbers each kind of document by the company's `NumberSequence` for it,
 * one in each unit of work. Approvals have an effect only where the host
 * gives `./PurchasingSubscriber`'s `applyDecisions` to its `Dispatcher`.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Purchasing from "@thomasfosterau/effect-biz-orm/purchasing/Purchasing";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses purchasing.
 * export const migrate = Migrator.run([Foundation.module, Purchasing.module]);
 *
 * console.log(Purchasing.module.name, Layer.isLayer(Purchasing.layer), Effect.isEffect(migrate));
 * // "purchasing" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.mergeAll(
  Layer.effect(PurchaseOrders.PurchaseOrders, Effect.flatMap(purchaseOrders, PurchaseOrders.make)),
  Layer.effect(
    PurchaseRequisitions.PurchaseRequisitions,
    Effect.flatMap(purchaseRequisitions, PurchaseRequisitions.make),
  ),
  Layer.effect(Receiving.Receiving, Effect.flatMap(receiving, Receiving.make)),
  Layer.effect(Replenishment.Replenishment, Effect.flatMap(replenishment, Replenishment.make)),
  Layer.effect(
    RequestsForQuotation.RequestsForQuotation,
    Effect.flatMap(requestsForQuotation, RequestsForQuotation.make),
  ),
).pipe(Layer.provide(PurchasingStores.layer));

/**
 * `PurchaseReturns`, over the tables of {@link module}. It is apart from
 * {@link layer} as it takes goods out of stock: give it inventory's
 * `PurchasingLink.layerReturnedGoods`, or `ReturnedGoods.layerUntracked` in a
 * host that keeps no stock.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as ReturnedGoods from "@thomasfosterau/effect-biz/purchasing/ReturnedGoods";
 * import * as Purchasing from "@thomasfosterau/effect-biz-orm/purchasing/Purchasing";
 *
 * export const returns = Purchasing.layerReturns.pipe(
 *   Layer.provide(ReturnedGoods.layerUntracked),
 * );
 *
 * console.log(Layer.isLayer(returns)); // true
 * ```
 */
export const layerReturns: Layer.Layer<
  PurchaseReturns.PurchaseReturns,
  never,
  Dependencies | ReturnedGoods.ReturnedGoods
> = Layer.effect(
  PurchaseReturns.PurchaseReturns,
  Effect.flatMap(purchaseReturns, PurchaseReturns.make),
).pipe(Layer.provide(PurchasingStores.layer));
