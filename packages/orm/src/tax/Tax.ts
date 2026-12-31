/**
 * Tax codes and settings kept in the host's database: Postgres, SQLite or
 * Cloudflare D1. It provides `TaxCodes` and `TaxSettings` of
 * `@thomasfosterau/effect-biz/tax`; `Taxes.layer` works out tax over them.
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
import * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
import * as TaxSettings from "@thomasfosterau/effect-biz/tax/TaxSettings";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import { implementations } from "./internal/implementations.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services = TaxCodes.TaxCodes | TaxSettings.TaxSettings;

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
 * import * as Tax from "@thomasfosterau/effect-biz-orm/tax/Tax";
 * import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the services.
 * export const migrate = Migrator.run([Foundation.module, Tax.module]);
 *
 * console.log(Tax.module.name, Layer.isLayer(Tax.layer), Effect.isEffect(migrate));
 * // "tax" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.effectContext(
  Effect.gen(function* () {
    const { taxCodes, taxSettings } = yield* implementations();

    return Context.make(TaxCodes.TaxCodes, yield* TaxCodes.make(taxCodes)).pipe(
      Context.add(TaxSettings.TaxSettings, yield* TaxSettings.make(taxSettings)),
    );
  }),
);
