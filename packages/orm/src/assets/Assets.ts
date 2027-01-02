/**
 * Assets that are kept in the host's database: Postgres, SQLite or Cloudflare
 * D1. It provides the services of `@thomasfosterau/effect-biz/assets`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the service over them. {@link layerFiles} keeps files with
 * assets, for a host that has a `BlobStore`.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Auth from "@thomasfosterau/effect-auth";
import * as AssetFiles from "@thomasfosterau/effect-biz/assets/AssetFiles";
import * as AssetRegister from "@thomasfosterau/effect-biz/assets/Assets";
import type * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import type * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import type * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import type * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import type { LookUp } from "../LookUp.js";
import type * as Dialect from "../sql/Dialect.js";
import type * as Migrator from "../sql/Migrator.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import { assets } from "./internal/assets.js";
import { files } from "./internal/files.js";
import { assetsLookUp } from "./internal/lookUp.js";
import { AssetStores } from "./internal/stores.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services = AssetRegister.Assets;

/** The database. */
type Database = SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer;

/** The database, and what the module asks the host for. */
export type Dependencies =
  | Database
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | Company.CompanyRepository
  | Departments.Departments
  | Employees.Employees
  | EventRecorder.EventRecorder
  | Id.IdGenerator
  | Locations.Locations
  | NumberSequence.NumberSequences
  | Warehouses.Warehouses;

/** What the module asks of others. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = assetsLookUp;

/** The module's tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The register of assets, over the tables of {@link module}.
 *
 * It numbers a company's assets by the company's `NumberSequence` for
 * `Asset.documentType`, but for those that have a number already.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Assets from "@thomasfosterau/effect-biz-orm/assets/Assets";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the services.
 * export const migrate = Migrator.run([Foundation.module, Assets.module]);
 *
 * console.log(Assets.module.name, Layer.isLayer(Assets.layer), Effect.isEffect(migrate));
 * // "assets" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.effect(
  AssetRegister.Assets,
  Effect.flatMap(assets(), AssetRegister.make),
).pipe(Layer.provide(AssetStores.layer));

/**
 * Keeps files with assets, in the host's `Attachments`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
 * import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
 * import * as Assets from "@thomasfosterau/effect-biz-orm/assets/Assets";
 *
 * // Your own store: this one is for tests, and forgets everything.
 * export const files = Assets.layerFiles.pipe(
 *   Layer.provide(Attachments.layer()),
 *   Layer.provide(BlobStore.layerMemory),
 * );
 *
 * console.log(Layer.isLayer(files)); // true
 * ```
 */
export const layerFiles: Layer.Layer<
  AssetFiles.AssetFiles,
  never,
  Database | Auth.Authorizer.Authorizer | Attachments.Attachments
> = Layer.effect(AssetFiles.AssetFiles, Effect.flatMap(files, AssetFiles.make)).pipe(
  Layer.provide(AssetStores.layer),
);
