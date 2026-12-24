/**
 * A ledger that is kept by effect-biz itself, in the host's database or in
 * memory: it provides the services of `./ledger` over the repositories.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Accounts from "../Accounts.js";
import * as Balances from "../Balances.js";
import * as JournalRecorder from "../JournalRecorder.js";
import * as Journals from "../Journals.js";
import * as AccountRepository from "./AccountRepository.js";
import * as Internal from "./internal/accounts.js";
import * as InternalBalances from "./internal/balances.js";
import * as InternalJournals from "./internal/journals.js";
import * as JournalRepository from "./JournalRepository.js";

/** The services of the ledger. */
export type Services =
  | Accounts.Accounts
  | Journals.Journals
  | JournalRecorder.JournalRecorder
  | Balances.Balances;

/** What the ledger keeps its data in, and what it asks the host for. */
export type Dependencies =
  | Auth.Authorizer.Authorizer
  | Effect.Services<typeof Internal.accounts>
  | Effect.Services<typeof InternalJournals.journals>;

/**
 * The ledger's services, over its repositories: those of {@link layerMemory},
 * or `./Sql`'s.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as Ledger from "@thomasfosterau/effect-biz/ledger/orm/Ledger";
 *
 * const inMemory = Ledger.layer.pipe(Layer.provide(Ledger.layerMemory));
 * console.log(Layer.isLayer(inMemory)); // true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.mergeAll(
  Layer.effect(Accounts.Accounts, Effect.flatMap(Internal.accounts, Accounts.make)),
  Layer.effect(Journals.Journals, Effect.flatMap(InternalJournals.journals, Journals.make)),
  Layer.effect(
    JournalRecorder.JournalRecorder,
    Effect.flatMap(InternalJournals.recorder, JournalRecorder.make),
  ),
  Layer.effect(Balances.Balances, Effect.flatMap(InternalBalances.balances, Balances.make)),
);

/** Both repositories in memory, for tests and embedded hosts. */
export const layerMemory: Layer.Layer<
  AccountRepository.AccountRepository | JournalRepository.JournalRepository
> = Layer.merge(AccountRepository.layerMemory, JournalRepository.layerMemory);
