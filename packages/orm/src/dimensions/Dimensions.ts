/**
 * Dimensions and their values, kept in the host's database: Postgres, SQLite
 * or Cloudflare D1. It provides the services of
 * `@thomasfosterau/effect-biz/dimensions`.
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
import * as Dimensions from "@thomasfosterau/effect-biz/dimensions/Dimensions";
import * as DimensionValues from "@thomasfosterau/effect-biz/dimensions/DimensionValues";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import { dimensions, values } from "./internal/implementations.js";
import { DimensionStores } from "./internal/stores.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services = Dimensions.Dimensions | DimensionValues.DimensionValues;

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
 * import * as Dimensions from "@thomasfosterau/effect-biz-orm/dimensions/Dimensions";
 * import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the services.
 * export const migrate = Migrator.run([Foundation.module, Dimensions.module]);
 *
 * console.log(Dimensions.module.name, Layer.isLayer(Dimensions.layer), Effect.isEffect(migrate));
 * // "dimensions" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.merge(
  Layer.effect(Dimensions.Dimensions, Effect.flatMap(dimensions(), Dimensions.make)),
  Layer.effect(DimensionValues.DimensionValues, Effect.flatMap(values(), DimensionValues.make)),
).pipe(Layer.provide(DimensionStores.layer));
