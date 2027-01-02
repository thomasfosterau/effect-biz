/**
 * Manufacturing that is kept in the host's database: Postgres, SQLite
 * or Cloudflare D1. It provides the services of `@thomasfosterau/effect-biz/manufacturing`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import type * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import { manufacturingLookUp } from "./internal/lookUp.js";
import type { LookUp } from "../LookUp.js";
import type * as Auth from "@thomasfosterau/effect-auth";
import type * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as Extension from "@thomasfosterau/effect-biz/Extension";
import type * as HolidayCalendar from "@thomasfosterau/effect-biz/HolidayCalendar";
import * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import * as Routings from "@thomasfosterau/effect-biz/manufacturing/Routings";
import * as WorkCentres from "@thomasfosterau/effect-biz/manufacturing/WorkCentres";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Dialect from "../sql/Dialect.js";
import type * as Migrator from "../sql/Migrator.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import { billsOfMaterials } from "./internal/billsOfMaterials.js";
import { routings } from "./internal/routings.js";
import { workCentres } from "./internal/workCentres.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services =
  | BillsOfMaterials.BillsOfMaterials
  | Routings.Routings
  | WorkCentres.WorkCentres;

/** The database, and what the module asks the host for. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | Company.CompanyRepository
  | EventRecorder.EventRecorder
  | Extension.ExtensionRegistry
  | HolidayCalendar.HolidayCalendars
  | Id.IdGenerator
  | ProductCosts.ProductCosts
  | Products.Products
  | Units.Units;

/** What the module asks of others. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = manufacturingLookUp;

/** The module's tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The module's services, over the tables of {@link module}.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Manufacturing from "@thomasfosterau/effect-biz-orm/manufacturing/Manufacturing";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the services.
 * export const migrate = Migrator.run([Foundation.module, Manufacturing.module]);
 *
 * console.log(Manufacturing.module.name, Layer.isLayer(Manufacturing.layer), Effect.isEffect(migrate));
 * // "manufacturing" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.mergeAll(
  Layer.effect(
    BillsOfMaterials.BillsOfMaterials,
    Effect.flatMap(billsOfMaterials, BillsOfMaterials.make),
  ),
  Layer.effect(Routings.Routings, Effect.flatMap(routings, Routings.make)),
  Layer.effect(WorkCentres.WorkCentres, Effect.flatMap(workCentres, WorkCentres.make)),
);
