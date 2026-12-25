/**
 * Payment terms kept in the host's database: Postgres, SQLite or Cloudflare
 * D1. It provides `PaymentTerms` of `@thomasfosterau/effect-biz/payment-terms`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Auth from "@thomasfosterau/effect-auth";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import { paymentTerms } from "./internal/paymentTerms.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services = PaymentTerms.PaymentTerms;

/** The database, and what the module asks the host for. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | EventRecorder.EventRecorder
  | Id.IdGenerator;

/** The module's tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The module's services, over the tables of {@link module}.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as PaymentTerms from "@thomasfosterau/effect-biz-orm/payment-terms/PaymentTerms";
 * import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the services.
 * export const migrate = Migrator.run([Foundation.module, PaymentTerms.module]);
 *
 * console.log(PaymentTerms.module.name, Layer.isLayer(PaymentTerms.layer), Effect.isEffect(migrate));
 * // "payment-terms" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.effect(
  PaymentTerms.PaymentTerms,
  Effect.flatMap(paymentTerms(), PaymentTerms.make),
);
