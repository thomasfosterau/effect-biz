/**
 * Purchasing that is kept in the host's database: Postgres, SQLite or
 * Cloudflare D1. It provides the services of
 * `@thomasfosterau/effect-biz/purchasing`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Auth from "@thomasfosterau/effect-auth";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import type * as Extension from "@thomasfosterau/effect-biz/Extension";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import type * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
import type * as ProductRepository from "@thomasfosterau/effect-biz/catalogue/ProductRepository";
import type * as SupplierProductRepository from "@thomasfosterau/effect-biz/catalogue/SupplierProductRepository";
import type * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import type * as UnitRepository from "@thomasfosterau/effect-biz/catalogue/UnitRepository";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import * as Replenishment from "@thomasfosterau/effect-biz/purchasing/Replenishment";
import * as RequestsForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestsForQuotation";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { purchaseOrders } from "./internal/purchaseOrders.js";
import { purchaseRequisitions } from "./internal/purchaseRequisitions.js";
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
  | PartyRepository.PartyRepository
  | ProductRepository.ProductRepository
  | ProfileRepository.ProfileRepository
  | SupplierProductRepository.SupplierProductRepository
  | SupplierProducts.SupplierProducts
  | UnitRepository.UnitRepository;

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
 * import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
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
