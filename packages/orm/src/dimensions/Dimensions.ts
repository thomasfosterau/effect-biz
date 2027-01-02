/**
 * Dimensions, their values and each company's rules, kept in the host's database: Postgres, SQLite
 * or Cloudflare D1. It provides the services of
 * `@thomasfosterau/effect-biz/dimensions`; `LineDimensions.layer` works out a
 * document's dimensions over them.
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
import * as DimensionDefaults from "@thomasfosterau/effect-biz/dimensions/DimensionDefaults";
import * as DimensionSettings from "@thomasfosterau/effect-biz/dimensions/DimensionSettings";
import * as DimensionValues from "@thomasfosterau/effect-biz/dimensions/DimensionValues";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Dialect from "../sql/Dialect.js";
import type * as Migrator from "../sql/Migrator.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import { dimensions, values } from "./internal/implementations.js";
import { rules } from "./internal/rules.js";
import { DimensionStores } from "./internal/stores.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services =
  | Dimensions.Dimensions
  | DimensionValues.DimensionValues
  | DimensionSettings.DimensionSettings
  | DimensionDefaults.DimensionDefaults;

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
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the services.
 * export const migrate = Migrator.run([Foundation.module, Dimensions.module]);
 *
 * console.log(Dimensions.module.name, Layer.isLayer(Dimensions.layer), Effect.isEffect(migrate));
 * // "dimensions" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.mergeAll(
  Layer.effect(Dimensions.Dimensions, Effect.flatMap(dimensions(), Dimensions.make)),
  Layer.effect(DimensionValues.DimensionValues, Effect.flatMap(values(), DimensionValues.make)),
  Layer.effectContext(
    Effect.gen(function* () {
      const { settings, defaults } = yield* rules();

      return Context.make(
        DimensionSettings.DimensionSettings,
        yield* DimensionSettings.make(settings),
      ).pipe(
        Context.add(DimensionDefaults.DimensionDefaults, yield* DimensionDefaults.make(defaults)),
      );
    }),
  ),
).pipe(Layer.provide(DimensionStores.layer));
