/**
 * A ledger that is kept in the host's database: Postgres, SQLite or
 * Cloudflare D1. It provides the services of `@thomasfosterau/effect-biz/ledger`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Auth from "@thomasfosterau/effect-auth";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
import * as FinancialStatements from "@thomasfosterau/effect-biz/ledger/FinancialStatements";
import * as JournalRecorder from "@thomasfosterau/effect-biz/ledger/JournalRecorder";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
import type * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
import type * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import * as InternalAccounts from "./internal/accounts.js";
import * as InternalBalances from "./internal/balances.js";
import * as InternalJournals from "./internal/journals.js";
import * as InternalPeriods from "./internal/periods.js";
import * as InternalStatements from "./internal/statements.js";
import * as Stores from "./internal/stores.js";
import * as Internal from "./internal/tables.js";

/** The services of the ledger. */
export type Services =
  | Accounts.Accounts
  | Journals.Journals
  | JournalRecorder.JournalRecorder
  | Balances.Balances
  | FinancialStatements.FinancialStatements
  | Periods.Periods;

/** The database, and what the ledger asks the host for. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | Company.CompanyRepository
  | EventRecorder.EventRecorder
  | ExchangeRate.ExchangeRates
  | Id.IdGenerator
  | NumberSequence.NumberSequences
  | WaitingPostings.WaitingPostings;

/**
 * The tables of the ledger, for `Migrator.run`: list it with
 * `Foundation.module`.
 */
export const module: Migrator.Module = Internal.module;

/**
 * The ledger's services, over the tables of {@link module}.
 *
 * It numbers journals by the company's `NumberSequence` for
 * `Journal.documentType`, one in each unit of work.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Ledger from "@thomasfosterau/effect-biz-orm/ledger/Ledger";
 * import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the ledger.
 * export const migrate = Migrator.run([Foundation.module, Ledger.module]);
 *
 * console.log(Ledger.module.name, Layer.isLayer(Ledger.layer), Effect.isEffect(migrate));
 * // "ledger" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.unwrap(
  Effect.map(Stores.make(), (stores) =>
    Layer.mergeAll(
      Layer.effect(
        Accounts.Accounts,
        Effect.flatMap(InternalAccounts.accounts(stores), Accounts.make),
      ),
      Layer.effect(
        Journals.Journals,
        Effect.flatMap(InternalJournals.journals(stores), Journals.make),
      ),
      Layer.effect(
        JournalRecorder.JournalRecorder,
        Effect.flatMap(InternalJournals.recorder(stores), JournalRecorder.make),
      ),
      Layer.effect(
        Balances.Balances,
        Effect.flatMap(InternalBalances.balances(stores), Balances.make),
      ),
      Layer.effect(
        FinancialStatements.FinancialStatements,
        Effect.flatMap(InternalStatements.statements(stores), FinancialStatements.make),
      ),
      Layer.effect(Periods.Periods, Effect.flatMap(InternalPeriods.periods(stores), Periods.make)),
    ),
  ),
);
