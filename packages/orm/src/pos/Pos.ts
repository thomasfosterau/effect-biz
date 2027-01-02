/**
 * Point of sale that is kept in the host's database: Postgres, SQLite or
 * Cloudflare D1. It provides the services of `@thomasfosterau/effect-biz/pos`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Auth from "@thomasfosterau/effect-auth";
import type * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import type * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as Registers from "@thomasfosterau/effect-biz/pos/Registers";
import * as Shifts from "@thomasfosterau/effect-biz/pos/Shifts";
import * as StoredValueExpiry from "@thomasfosterau/effect-biz/pos/StoredValueExpiry";
import * as StoredValues from "@thomasfosterau/effect-biz/pos/StoredValues";
import * as Stores from "@thomasfosterau/effect-biz/pos/Stores";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Dialect from "../sql/Dialect.js";
import type * as Migrator from "../sql/Migrator.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import type { LookUp } from "../LookUp.js";
import { posLookUp } from "./internal/lookUp.js";
import { registers, stores } from "./internal/places.js";
import { PosStores } from "./internal/repositories.js";
import { shifts } from "./internal/shifts.js";
import { expiry, storedValues } from "./internal/values.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services =
  | Registers.Registers
  | Shifts.Shifts
  | StoredValueExpiry.StoredValueExpiry
  | StoredValues.StoredValues
  | Stores.Stores;

/** The database, and what the module asks the host for. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | Company.CompanyRepository
  | EventRecorder.EventRecorder
  | Id.IdGenerator
  | Locations.Locations
  | Parties.Parties
  | PriceLists.PriceLists
  | Warehouses.Warehouses;

/** What the module asks of others. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = posLookUp;

/** The module's tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The module's services, over the tables of {@link module}.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Pos from "@thomasfosterau/effect-biz-orm/pos/Pos";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the services.
 * export const migrate = Migrator.run([Foundation.module, Pos.module]);
 *
 * console.log(Pos.module.name, Layer.isLayer(Pos.layer), Effect.isEffect(migrate));
 * // "pos" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.mergeAll(
  Layer.effect(Stores.Stores, Effect.flatMap(stores, Stores.make)),
  Layer.effect(Registers.Registers, Effect.flatMap(registers, Registers.make)),
  Layer.effect(Shifts.Shifts, Effect.flatMap(shifts, Shifts.make)),
  Layer.effect(StoredValues.StoredValues, Effect.flatMap(storedValues, StoredValues.make)),
  Layer.effect(StoredValueExpiry.StoredValueExpiry, Effect.flatMap(expiry, StoredValueExpiry.make)),
).pipe(
  Layer.provide(
    Layer.mergeAll(PosStores.layer, Digest.layerWebCrypto, SecureRandom.layerWebCrypto),
  ),
);
