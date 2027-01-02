/**
 * One journal a day of what stock is worth, for companies that choose it,
 * kept in the host's database: Postgres, SQLite or Cloudflare D1. It provides
 * `DailyJournals` and `CollectedPostings` of
 * `@thomasfosterau/effect-biz/inventory/DailyJournals`.
 *
 * It is apart from `./Inventory`, as only a host that lets its companies
 * choose needs it.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Auth from "@thomasfosterau/effect-auth";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import * as DailyJournals from "@thomasfosterau/effect-biz/inventory/DailyJournals";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Internal from "./internal/dailyJournals.js";

/** The choice, and what is collected by it. */
export type Services = DailyJournals.DailyJournals | DailyJournals.CollectedPostings;

/** The database, and what they ask the host for. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | Company.CompanyRepository
  | EventRecorder.EventRecorder
  | Id.IdGenerator;

/** The tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * Both services, over the tables of {@link module}. Give the host's
 * dispatcher `LedgerLink.postValuationsAsChosen`, `WaitingPostings.layer` its
 * `posterAsChosen`, and run `LedgerLink.postDays` as a job.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as LedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
 * import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
 * import * as DailyJournals from "@thomasfosterau/effect-biz-orm/inventory/DailyJournals";
 *
 * export const waiting = Layer.unwrap(
 *   Effect.map(LedgerLink.posterAsChosen, (poster) => WaitingPostings.layer([poster])),
 * ).pipe(Layer.provideMerge(DailyJournals.layer));
 *
 * console.log(DailyJournals.module.name); // "inventory-daily-journals"
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.effectContext(
  Effect.gen(function* () {
    const { daily, collection } = yield* Internal.implementations();

    return Context.make(DailyJournals.CollectedPostings, collection).pipe(
      Context.add(DailyJournals.DailyJournals, yield* DailyJournals.make(daily)),
    );
  }),
);
