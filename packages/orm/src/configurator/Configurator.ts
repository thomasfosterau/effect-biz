/**
 * Configurable products and their configurations, kept in the host's
 * database: Postgres, SQLite or Cloudflare D1. It provides the services of
 * `@thomasfosterau/effect-biz/configurator`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, {@link layer}
 * the services over them, and {@link layerConfiguredPrices} what the
 * catalogue prices configured variants by.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Auth from "@thomasfosterau/effect-auth";
import * as ConfiguredPrices from "@thomasfosterau/effect-biz/catalogue/ConfiguredPrices";
import type * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import type * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import type * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import * as ConfigurableProducts from "@thomasfosterau/effect-biz/configurator/ConfigurableProducts";
import * as Configurator from "@thomasfosterau/effect-biz/configurator/Configurator";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import type * as Routings from "@thomasfosterau/effect-biz/manufacturing/Routings";
import type * as WorkCentres from "@thomasfosterau/effect-biz/manufacturing/WorkCentres";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import type { LookUp } from "../LookUp.js";
import type * as Dialect from "../sql/Dialect.js";
import type * as Migrator from "../sql/Migrator.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import { configurableProducts } from "./internal/configurableProducts.js";
import { configurator } from "./internal/configurator.js";
import { configuratorLookUp } from "./internal/lookUp.js";
import { configuredPrices } from "./internal/configuredPrices.js";
import { ConfiguratorStores } from "./internal/stores.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services = ConfigurableProducts.ConfigurableProducts | Configurator.Configurator;

type Database = SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer;

/** The database, and what the module asks the host for: the catalogue and manufacturing among it. */
export type Dependencies =
  | Database
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | Company.CompanyRepository
  | EventRecorder.EventRecorder
  | Id.IdGenerator
  | Products.Products
  | Units.Units
  | Pricing.Pricing
  | BillsOfMaterials.BillsOfMaterials
  | Routings.Routings
  | WorkCentres.WorkCentres;

/** What the module asks of others. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = configuratorLookUp;

/** The module's tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * What the options of configured variants add to their price, for the
 * catalogue's layer: provide it beneath that, as it needs nothing but the
 * database. Without it a configured variant has a price only where a list
 * names it.
 */
export const layerConfiguredPrices: Layer.Layer<never, never, Database> = Layer.effect(
  ConfiguredPrices.ConfiguredPrices,
  configuredPrices,
).pipe(Layer.provide(ConfiguratorStores.layer));

/**
 * The module's services, over the tables of {@link module}.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Catalogue from "@thomasfosterau/effect-biz-orm/catalogue/Catalogue";
 * import * as Configurator from "@thomasfosterau/effect-biz-orm/configurator/Configurator";
 * import * as Manufacturing from "@thomasfosterau/effect-biz-orm/manufacturing/Manufacturing";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the services.
 * export const migrate = Migrator.run([Foundation.module, Configurator.module]);
 *
 * // The catalogue prices by what the configurator says, and the configurator asks the rest.
 * export const layer = Configurator.layer.pipe(
 *   Layer.provideMerge(Manufacturing.layer),
 *   Layer.provideMerge(
 *     Catalogue.layer({ rounding: "half-from-zero" }).pipe(
 *       Layer.provide(Configurator.layerConfiguredPrices),
 *     ),
 *   ),
 * );
 *
 * console.log(Configurator.module.name, Layer.isLayer(layer), Effect.isEffect(migrate));
 * // "configurator" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.merge(
  Layer.effect(
    ConfigurableProducts.ConfigurableProducts,
    Effect.flatMap(configurableProducts(), ConfigurableProducts.make),
  ),
  Layer.effect(Configurator.Configurator, Effect.flatMap(configurator(), Configurator.make)),
).pipe(Layer.provide([ConfiguratorStores.layer, Digest.layerWebCrypto]));
