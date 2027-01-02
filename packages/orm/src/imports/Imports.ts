/**
 * Imports that are kept in the host's database: Postgres, SQLite or
 * Cloudflare D1. It provides the services of `@thomasfosterau/effect-biz/imports`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Auth from "@thomasfosterau/effect-auth";
import type * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import * as ImportJobs from "@thomasfosterau/effect-biz/imports/ImportJobs";
import * as ImportMappings from "@thomasfosterau/effect-biz/imports/ImportMappings";
import * as ImportReferences from "@thomasfosterau/effect-biz/imports/ImportReferences";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Dialect from "../sql/Dialect.js";
import type * as Migrator from "../sql/Migrator.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import { jobs } from "./internal/jobs.js";
import { mappings } from "./internal/mappings.js";
import { references } from "./internal/references.js";
import { ImportsStores } from "./internal/stores.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services =
  | ImportJobs.ImportJobs
  | ImportMappings.ImportMappings
  | ImportReferences.ImportReferences;

/** The database, and what the module asks the host for. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | BlobStore.BlobStore
  | EventRecorder.EventRecorder
  | Id.IdGenerator
  | Importer.Importers;

/** The module's tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The module's services, over the tables of {@link module}. The services that
 * the host's importers save with must share its `UnitOfWork`, as those of
 * this package do: a row commits with its cross-reference, and a dry run
 * drops what they stored.
 *
 * A file is in the host's `BlobStore`, under the tenant's id and the
 * import's, until the import is over.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Imports from "@thomasfosterau/effect-biz-orm/imports/Imports";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the services.
 * export const migrate = Migrator.run([Foundation.module, Imports.module]);
 *
 * console.log(Imports.module.name, Layer.isLayer(Imports.layer), Effect.isEffect(migrate));
 * // "imports" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.mergeAll(
  Layer.effect(ImportJobs.ImportJobs, Effect.flatMap(jobs(), ImportJobs.make)),
  Layer.effect(ImportMappings.ImportMappings, Effect.flatMap(mappings(), ImportMappings.make)),
  Layer.effect(
    ImportReferences.ImportReferences,
    Effect.flatMap(references, ImportReferences.make),
  ),
).pipe(Layer.provide([ImportsStores.layer, Digest.layerWebCrypto]));
