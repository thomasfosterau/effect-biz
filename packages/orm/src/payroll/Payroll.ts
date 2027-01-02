/**
 * Payroll that is kept in the host's database: Postgres, SQLite
 * or Cloudflare D1. It provides the services of `@thomasfosterau/effect-biz/payroll`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Auth from "@thomasfosterau/effect-auth";
import type * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
import type * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import * as PayCalendars from "@thomasfosterau/effect-biz/payroll/PayCalendars";
import type * as PayeeAccounts from "@thomasfosterau/effect-biz/payables/PayeeAccounts";
import * as PayItems from "@thomasfosterau/effect-biz/payroll/PayItems";
import * as PaySetups from "@thomasfosterau/effect-biz/payroll/PaySetups";
import type * as PayrollRules from "@thomasfosterau/effect-biz/payroll/PayrollRules";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import type { LookUp } from "../LookUp.js";
import type * as Dialect from "../sql/Dialect.js";
import type * as Migrator from "../sql/Migrator.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import { implementations } from "./internal/implementations.js";
import { payrollLookUp } from "./internal/lookUp.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services = PayCalendars.PayCalendars | PayItems.PayItems | PaySetups.PaySetups;

/** The database, and what the module asks the host for. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | EventRecorder.EventRecorder
  | Id.IdGenerator
  | Company.CompanyRepository
  | PayrollRules.PayrollRules
  | Employees.Employees
  | EmploymentContracts.EmploymentContracts
  | PayeeAccounts.PayeeAccounts;

/** What the module asks of others. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = payrollLookUp;

/** The module's tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The module's services, over the tables of {@link module}.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Payroll from "@thomasfosterau/effect-biz-orm/payroll/Payroll";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the services.
 * export const migrate = Migrator.run([Foundation.module, Payroll.module]);
 *
 * console.log(Payroll.module.name, Layer.isLayer(Payroll.layer), Effect.isEffect(migrate));
 * // "payroll" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.effectContext(
  Effect.gen(function* () {
    const { payCalendars, payItems, paySetups } = yield* implementations();

    return Context.make(PayCalendars.PayCalendars, yield* PayCalendars.make(payCalendars)).pipe(
      Context.add(PayItems.PayItems, yield* PayItems.make(payItems)),
      Context.add(PaySetups.PaySetups, yield* PaySetups.make(paySetups)),
    );
  }),
);
