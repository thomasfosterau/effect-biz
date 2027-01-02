/**
 * Employees, their contracts and checklists, departments and positions that are
 * kept in the host's database: Postgres, SQLite or Cloudflare D1. It provides
 * the services of `@thomasfosterau/effect-biz/hr`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them. `./OrgChart` tells approvals who
 * manages whom, and `./HrSubscriber` starts checklists and follows merged parties.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import { hrLookUp } from "./internal/lookUp.js";
import type { LookUp } from "../LookUp.js";
import type * as Auth from "@thomasfosterau/effect-auth";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Checklists from "@thomasfosterau/effect-biz/hr/Checklists";
import * as ChecklistTemplates from "@thomasfosterau/effect-biz/hr/ChecklistTemplates";
import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
import * as LeaveLedger from "@thomasfosterau/effect-biz/hr/LeaveLedger";
import type * as LeaveRules from "@thomasfosterau/effect-biz/hr/LeaveRules";
import * as LeaveRequests from "@thomasfosterau/effect-biz/hr/LeaveRequests";
import * as LeaveTypes from "@thomasfosterau/effect-biz/hr/LeaveTypes";
import * as PersonalRecords from "@thomasfosterau/effect-biz/hr/PersonalRecords";
import * as Positions from "@thomasfosterau/effect-biz/hr/Positions";
import * as TaxNumbers from "@thomasfosterau/effect-biz/hr/TaxNumbers";
import type * as HolidayCalendar from "@thomasfosterau/effect-biz/HolidayCalendar";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import type * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as SecretStore from "@thomasfosterau/effect-biz/SecretStore";
import type * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import type * as Dialect from "../sql/Dialect.js";
import type * as Migrator from "../sql/Migrator.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import { checklists, checklistTemplates } from "./internal/checklists.js";
import { contracts } from "./internal/contracts.js";
import { departments } from "./internal/departments.js";
import { employees } from "./internal/employees.js";
import { leaveLedger } from "./internal/leaveLedger.js";
import { leaveRequests } from "./internal/leaveRequests.js";
import { leaveTypes } from "./internal/leaveTypes.js";
import { personalRecords } from "./internal/personalRecords.js";
import { positions } from "./internal/positions.js";
import { HrStores } from "./internal/stores.js";
import * as Internal from "./internal/tables.js";
import { taxNumbers } from "./internal/taxNumbers.js";

/** The services of the module. */
export type Services =
  | Checklists.Checklists
  | ChecklistTemplates.ChecklistTemplates
  | Departments.Departments
  | Employees.Employees
  | EmploymentContracts.EmploymentContracts
  | PersonalRecords.PersonalRecords
  | Positions.Positions;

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
  | NumberSequence.NumberSequences
  | Parties.Parties;

/** What the module asks of others. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = hrLookUp;

/** The module's tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The module's services, over the tables of {@link module}.
 *
 * It numbers a company's employees by the company's `NumberSequence` for
 * `Employee.documentType`, but for those hired with a number already.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Hr from "@thomasfosterau/effect-biz-orm/hr/Hr";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the services.
 * export const migrate = Migrator.run([Foundation.module, Hr.module]);
 *
 * console.log(Hr.module.name, Layer.isLayer(Hr.layer), Effect.isEffect(migrate));
 * // "hr" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.mergeAll(
  Layer.effect(
    Checklists.Checklists,
    Effect.flatMap(checklists, ({ service }) => Checklists.make(service)),
  ),
  Layer.effect(
    ChecklistTemplates.ChecklistTemplates,
    Effect.flatMap(checklistTemplates, ChecklistTemplates.make),
  ),
  Layer.effect(Departments.Departments, Effect.flatMap(departments, Departments.make)),
  Layer.effect(Employees.Employees, Effect.flatMap(employees, Employees.make)),
  Layer.effect(
    EmploymentContracts.EmploymentContracts,
    Effect.flatMap(contracts, EmploymentContracts.make),
  ),
  Layer.effect(
    PersonalRecords.PersonalRecords,
    Effect.flatMap(personalRecords, PersonalRecords.make),
  ),
  Layer.effect(Positions.Positions, Effect.flatMap(positions, Positions.make)),
).pipe(Layer.provide(HrStores.layer));

/**
 * Keeps employees' tax numbers in the host's `SecretStore`, and where each is
 * in the tables of {@link module}. {@link layer} does without it: provide it
 * only when you must hold the numbers, and have a store that encrypts them.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as SecretStore from "@thomasfosterau/effect-biz/SecretStore";
 * import * as Hr from "@thomasfosterau/effect-biz-orm/hr/Hr";
 *
 * // Your own store: this one is for tests, and forgets everything.
 * export const taxNumbers = Hr.layerTaxNumbers.pipe(Layer.provide(SecretStore.layerMemory));
 *
 * console.log(Layer.isLayer(taxNumbers)); // true
 * ```
 */
export const layerTaxNumbers: Layer.Layer<
  TaxNumbers.TaxNumbers,
  never,
  Dependencies | Identifier.IdentifierSchemes | SecretStore.SecretStore
> = Layer.effect(TaxNumbers.TaxNumbers, Effect.flatMap(taxNumbers, TaxNumbers.make)).pipe(
  Layer.provide(HrStores.layer),
);

/**
 * The leave types and the leave ledger, over the tables of {@link module}, by
 * the host's `LeaveRules`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as LeaveRules from "@thomasfosterau/effect-biz/hr/LeaveRules";
 * import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
 * import * as Hr from "@thomasfosterau/effect-biz-orm/hr/Hr";
 *
 * // A locale package's rules, your own, or both.
 * const rules = LeaveRules.layer({
 *   "acme.annual": LeaveRules.proportional({
 *     leave: Decimal.make("4"),
 *     per: Decimal.make("52"),
 *     rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 4 }),
 *   }),
 * });
 *
 * export const leave = Hr.layerLeave.pipe(Layer.provide(rules));
 *
 * console.log(Layer.isLayer(leave)); // true
 * ```
 */
export const layerLeave: Layer.Layer<
  LeaveLedger.LeaveLedger | LeaveTypes.LeaveTypes,
  never,
  Exclude<Dependencies, NumberSequence.NumberSequences | Parties.Parties> | LeaveRules.LeaveRules
> = Layer.mergeAll(
  Layer.effect(LeaveLedger.LeaveLedger, Effect.flatMap(leaveLedger, LeaveLedger.make)),
  Layer.effect(LeaveTypes.LeaveTypes, Effect.flatMap(leaveTypes, LeaveTypes.make)),
).pipe(Layer.provide(HrStores.layer));

/**
 * Leave requests, over the tables of {@link module}. `Approvals` says who has
 * to approve each, and the host's `HolidayCalendars` which days nobody works.
 * Give the `Dispatcher` `HrSubscriber.applyLeaveDecisions` too.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
 * import * as Hr from "@thomasfosterau/effect-biz-orm/hr/Hr";
 * import * as OrgChart from "@thomasfosterau/effect-biz-orm/hr/OrgChart";
 * import * as Workflow from "@thomasfosterau/effect-biz-orm/workflow/Workflow";
 *
 * // The employees' own chart says who somebody's manager is.
 * export const requests = Hr.layerLeaveRequests.pipe(
 *   Layer.provide(Workflow.layer),
 *   Layer.provide(OrgChart.layer),
 *   Layer.provide(Localisation.layerDefault),
 * );
 *
 * console.log(Layer.isLayer(requests)); // true
 * ```
 */
export const layerLeaveRequests: Layer.Layer<
  LeaveRequests.LeaveRequests,
  never,
  | Exclude<Dependencies, NumberSequence.NumberSequences | Parties.Parties>
  | Approvals.Approvals
  | HolidayCalendar.HolidayCalendars
> = Layer.effect(
  LeaveRequests.LeaveRequests,
  Effect.flatMap(leaveRequests, LeaveRequests.make),
).pipe(Layer.provide(HrStores.layer));
