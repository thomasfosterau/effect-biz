/**
 * Payables, payees' accounts and payment batches that are kept in the host's database:
 * Postgres, SQLite or Cloudflare D1. It provides the services of
 * `@thomasfosterau/effect-biz/payables`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them. Nothing is owed until the host gives
 * `./BillsLink`'s `followBills` to its `Dispatcher`.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import { payablesLookUp } from "./internal/lookUp.js";
import type { LookUp } from "../LookUp.js";
import type * as Auth from "@thomasfosterau/effect-auth";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import type * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import type * as BankFiles from "@thomasfosterau/effect-biz/payables/BankFiles";
import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as PayableRecorder from "@thomasfosterau/effect-biz/payables/PayableRecorder";
import * as PayableService from "@thomasfosterau/effect-biz/payables/Payables";
import * as PaymentBatchService from "@thomasfosterau/effect-biz/payables/PaymentBatches";
import * as PayeeAccountService from "@thomasfosterau/effect-biz/payables/PayeeAccounts";
import type * as Dialect from "../sql/Dialect.js";
import type * as Migrator from "../sql/Migrator.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import { payeeAccounts } from "./internal/accounts.js";
import { paymentBatches } from "./internal/batches.js";
import { payables } from "./internal/payables.js";
import { payableRecorder } from "./internal/recorder.js";
import { PayableStore, PayeeAccountStore, PaymentBatchStore } from "./internal/stores.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services =
  | PayableService.Payables
  | PayableRecorder.PayableRecorder
  | PayeeAccountService.PayeeAccounts
  | PaymentBatchService.PaymentBatches;

/** The database, and what the module asks the host for. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | UnitOfWork.UnitOfWork
  | Approvals.Approvals
  | Auth.Authorizer.Authorizer
  | BankFiles.BankFiles
  | Company.CompanyRepository
  | EventRecorder.EventRecorder
  | ExchangeRate.ExchangeRates
  | Id.IdGenerator
  | Identifier.IdentifierSchemes
  | NumberSequence.NumberSequences
  | Parties.Parties;

/** What the module asks of others. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = payablesLookUp;

/** The module's tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The module's services, over the tables of {@link module}.
 *
 * It numbers payment batches by the company's `NumberSequence` for them.
 * Approvals have an effect on them only once a `Dispatcher` has
 * `./PayablesSubscriber`'s `applyDecisions`.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Payables from "@thomasfosterau/effect-biz-orm/payables/Payables";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the service.
 * export const migrate = Migrator.run([Foundation.module, Payables.module]);
 *
 * console.log(Payables.module.name, Layer.isLayer(Payables.layer), Effect.isEffect(migrate));
 * // "payables" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.mergeAll(
  Layer.effect(PayableService.Payables, Effect.flatMap(payables, PayableService.make)),
  Layer.effect(
    PayableRecorder.PayableRecorder,
    Effect.flatMap(payableRecorder, PayableRecorder.make),
  ),
  Layer.effect(
    PayeeAccountService.PayeeAccounts,
    Effect.flatMap(payeeAccounts, PayeeAccountService.make),
  ),
  Layer.effect(
    PaymentBatchService.PaymentBatches,
    Effect.flatMap(paymentBatches, PaymentBatchService.make),
  ),
).pipe(
  Layer.provide(
    Layer.mergeAll(PayableStore.layer, PayeeAccountStore.layer, PaymentBatchStore.layer),
  ),
);
