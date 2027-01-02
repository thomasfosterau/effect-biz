/**
 * Payables that are kept in the host's database: Postgres, SQLite or
 * Cloudflare D1. It provides the service of `@thomasfosterau/effect-biz/payables`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the service over them. Nothing is owed until the host gives
 * `./BillsLink`'s `followBills` to its `Dispatcher`.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Auth from "@thomasfosterau/effect-auth";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as PayableService from "@thomasfosterau/effect-biz/payables/Payables";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import { payables } from "./internal/payables.js";
import { PayableStore } from "./internal/stores.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services = PayableService.Payables;

/** The database, and what the module asks the host for. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | Company.CompanyRepository
  | EventRecorder.EventRecorder;

/** The module's tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The module's service, over the tables of {@link module}.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Payables from "@thomasfosterau/effect-biz-orm/payables/Payables";
 * import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the service.
 * export const migrate = Migrator.run([Foundation.module, Payables.module]);
 *
 * console.log(Payables.module.name, Layer.isLayer(Payables.layer), Effect.isEffect(migrate));
 * // "payables" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.effect(
  PayableService.Payables,
  Effect.flatMap(payables, PayableService.make),
).pipe(Layer.provide(PayableStore.layer));
