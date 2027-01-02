/**
 * Supplier bills that are kept in the host's database: Postgres, SQLite or
 * Cloudflare D1. It provides the services of `@thomasfosterau/effect-biz/bills`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import { billsLookUp } from "./internal/lookUp.js";
import type { LookUp } from "../LookUp.js";
import type * as Auth from "@thomasfosterau/effect-auth";
import * as BillSettings from "@thomasfosterau/effect-biz/bills/BillSettings";
import * as BillService from "@thomasfosterau/effect-biz/bills/Bills";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import type * as Extension from "@thomasfosterau/effect-biz/Extension";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import type * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import type * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import type * as Dialect from "../sql/Dialect.js";
import type * as Migrator from "../sql/Migrator.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import type * as Taxes from "@thomasfosterau/effect-biz/tax/Taxes";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import { bills, settings } from "./internal/bills.js";
import { BillStore } from "./internal/stores.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services = BillService.Bills | BillSettings.BillSettings;

/** The database, and what the module asks the host for. */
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
  | PaymentTerms.PaymentTerms
  | Profiles.Profiles
  | Receiving.Receiving
  | Taxes.Taxes;

/** What the module asks of others. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = billsLookUp;

/** The module's tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The module's services, over the tables of {@link module}.
 *
 * It numbers bills by the company's `NumberSequence` for them. Approvals have
 * an effect only where the host gives `./BillsSubscriber`'s `applyDecisions`
 * to its `Dispatcher`.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Bills from "@thomasfosterau/effect-biz-orm/bills/Bills";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the service.
 * export const migrate = Migrator.run([Foundation.module, Bills.module]);
 *
 * console.log(Bills.module.name, Layer.isLayer(Bills.layer), Effect.isEffect(migrate));
 * // "bills" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.merge(
  Layer.effect(BillService.Bills, Effect.flatMap(bills, BillService.make)),
  Layer.effect(BillSettings.BillSettings, Effect.flatMap(settings, BillSettings.make)),
).pipe(Layer.provide(BillStore.layer));
