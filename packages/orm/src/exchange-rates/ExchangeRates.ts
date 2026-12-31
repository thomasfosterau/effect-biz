/**
 * Exchange rates kept in the host's database: Postgres, SQLite or Cloudflare
 * D1. It provides `RateEntries` of `@thomasfosterau/effect-biz/exchange-rates`,
 * and core's `ExchangeRates` port, which answers from the rates entered.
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
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as RateEntries from "@thomasfosterau/effect-biz/exchange-rates/RateEntries";
import type * as RateSource from "@thomasfosterau/effect-biz/exchange-rates/RateSource";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import { rateEntries } from "./internal/rateEntries.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services = RateEntries.RateEntries | ExchangeRate.ExchangeRates;

/** The database, and what the module asks the host for. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | EventRecorder.EventRecorder
  | Id.IdGenerator
  | RateSource.RateSource;

/** The module's tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The module's services, over the tables of {@link module}. `RateSource` is
 * where imports come from: `RateSource.layerNone` when there are none.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as ExchangeRates from "@thomasfosterau/effect-biz-orm/exchange-rates/ExchangeRates";
 * import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the services.
 * export const migrate = Migrator.run([Foundation.module, ExchangeRates.module]);
 *
 * console.log(ExchangeRates.module.name, Layer.isLayer(ExchangeRates.layer), Effect.isEffect(migrate));
 * // "exchange-rates" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.effectContext(
  Effect.gen(function* () {
    const { implementation, port } = yield* rateEntries();

    return Context.make(RateEntries.RateEntries, yield* RateEntries.make(implementation)).pipe(
      Context.add(ExchangeRate.ExchangeRates, port),
    );
  }),
);
