/**
 * Which accounts a company's modules post to, kept in the host's database:
 * Postgres, SQLite or Cloudflare D1. It provides `AccountMappings` of
 * `@thomasfosterau/effect-biz/ledger`.
 *
 * It is apart from `./Ledger`, as a company whose ledger is elsewhere needs a
 * mapping to its accounts too.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Auth from "@thomasfosterau/effect-auth";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import type * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import type * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Internal from "./internal/mappings.js";

/** The database, the ledger's accounts, and what the mapping asks the host for. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | Company.CompanyRepository
  | EventRecorder.EventRecorder
  | Accounts.Accounts
  | PostingNeeds.PostingNeeds;

/** The table of the mappings, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The account mapping service, over the table of {@link module}. `Accounts`
 * is of whichever ledger the company has.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as AccountMappings from "@thomasfosterau/effect-biz-orm/ledger/AccountMappings";
 * import * as Ledger from "@thomasfosterau/effect-biz-orm/ledger/Ledger";
 * import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
 *
 * export const ledger = AccountMappings.layer.pipe(
 *   Layer.provideMerge(Ledger.layer),
 *   Layer.provide(PostingNeeds.layer([])),
 * );
 *
 * console.log(AccountMappings.module.name); // "ledger-mappings"
 * ```
 */
export const layer: Layer.Layer<AccountMappings.AccountMappings, never, Dependencies> =
  Layer.effect(
    AccountMappings.AccountMappings,
    Effect.flatMap(Internal.make(), AccountMappings.make),
  );
