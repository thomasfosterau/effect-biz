/**
 * Receivables that are kept in the host's database: Postgres, SQLite
 * or Cloudflare D1. It provides the services of `@thomasfosterau/effect-biz/receivables`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them. Nothing is owed until the host gives
 * `./InvoicingLink`'s `followInvoices` to its `Dispatcher`.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import { receivablesLookUp } from "./internal/lookUp.js";
import type { LookUp } from "../LookUp.js";
import type * as Auth from "@thomasfosterau/effect-auth";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Allocations from "@thomasfosterau/effect-biz/receivables/Allocations";
import * as CustomerPayments from "@thomasfosterau/effect-biz/receivables/CustomerPayments";
import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as Receivables from "@thomasfosterau/effect-biz/receivables/Receivables";
import type * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import type * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Dialect from "../sql/Dialect.js";
import type * as Migrator from "../sql/Migrator.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import { allocations } from "./internal/allocations.js";
import { payments } from "./internal/payments.js";
import { receivables } from "./internal/receivables.js";
import { ReceivableStore } from "./internal/stores.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services =
  | Receivables.Receivables
  | Allocations.Allocations
  | CustomerPayments.CustomerPayments;

/** The database, and what the module asks the host for. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | Company.CompanyRepository
  | EventRecorder.EventRecorder
  | ExchangeRate.ExchangeRates
  | Id.IdGenerator
  | NumberSequence.NumberSequences
  | Parties.Parties
  | Profiles.Profiles;

/** What the module asks of others. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = receivablesLookUp;

/** The module's tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The module's services, over the tables of {@link module}.
 *
 * Each company numbers its customers' payments and refunds by its
 * `NumberSequence` for `CustomerPayment.documentType`, one in each unit of work.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Receivables from "@thomasfosterau/effect-biz-orm/receivables/Receivables";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the services.
 * export const migrate = Migrator.run([Foundation.module, Receivables.module]);
 *
 * console.log(Receivables.module.name, Layer.isLayer(Receivables.layer), Effect.isEffect(migrate));
 * // "receivables" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.mergeAll(
  Layer.effect(Receivables.Receivables, Effect.flatMap(receivables, Receivables.make)),
  Layer.effect(Allocations.Allocations, Effect.flatMap(allocations, Allocations.make)),
  Layer.effect(CustomerPayments.CustomerPayments, Effect.flatMap(payments, CustomerPayments.make)),
).pipe(Layer.provide(ReceivableStore.layer));
