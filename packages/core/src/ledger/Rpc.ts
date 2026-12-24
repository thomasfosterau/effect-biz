/**
 * The ledger over `effect/rpc`: the chart of accounts, the journals, and
 * what they come to. What only modules may do, `Journals.record` and
 * `retract`, is not served.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Api from "../Api.js";
import * as Audit from "../Audit.js";
import * as Account from "./Account.js";
import * as Balance from "./Balance.js";
import * as Internal from "./internal/api.js";
import * as Journal from "./Journal.js";

const error = Api.Errors;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** The commands and queries of `Accounts` and `Balances`, and those of `Journals` that people use. */
export const LedgerRpcs = RpcGroup.make(
  Rpc.make("account.create", { payload: Account.CreateInput, success: Account.Account, error }),
  Rpc.make("account.get", {
    payload: { id: Account.AccountId },
    success: Account.Account,
    error,
  }),
  Rpc.make("account.list", {
    payload: Internal.ListAccounts,
    success: Api.page(Account.Account),
    error,
  }),
  Rpc.make("account.update", {
    payload: { id: Account.AccountId, input: Account.UpdateInput, version },
    success: Account.Account,
    error,
  }),
  Rpc.make("account.archive", {
    payload: { id: Account.AccountId, version },
    success: Account.Account,
    error,
  }),
  Rpc.make("account.restore", {
    payload: { id: Account.AccountId, version },
    success: Account.Account,
    error,
  }),
  Rpc.make("account.activity", {
    payload: { id: Account.AccountId, input: Schema.optionalKey(Balance.ActivityInput) },
    success: Balance.Activity,
    error,
  }),
  Rpc.make("account.trial-balance", {
    payload: Balance.TrialBalanceInput,
    success: Balance.TrialBalance,
    error,
  }),
  Rpc.make("journal.create", { payload: Journal.CreateInput, success: Journal.Journal, error }),
  Rpc.make("journal.get", {
    payload: { id: Journal.JournalId },
    success: Journal.Journal,
    error,
  }),
  Rpc.make("journal.list", {
    payload: Internal.SearchJournals,
    success: Api.page(Journal.Journal),
    error,
  }),
  Rpc.make("journal.update", {
    payload: { id: Journal.JournalId, input: Journal.UpdateInput, version },
    success: Journal.Journal,
    error,
  }),
  Rpc.make("journal.post", {
    payload: { id: Journal.JournalId, version },
    success: Journal.Journal,
    error,
  }),
  Rpc.make("journal.cancel", {
    payload: { id: Journal.JournalId, version },
    success: Journal.Journal,
    error,
  }),
  Rpc.make("journal.reverse", {
    payload: {
      id: Journal.JournalId,
      input: Schema.optionalKey(Journal.ReverseInput),
      version,
    },
    success: Journal.Journal,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("ledger.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link LedgerRpcs}.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as LedgerRpc from "@thomasfosterau/effect-biz/ledger/Rpc";
 *
 * // Give it the services, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(LedgerRpc.LedgerRpcs).pipe(
 *   Layer.provide(LedgerRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(LedgerRpc.LedgerRpcs.requests.has("ledger.journal.post")); // true
 * ```
 */
export const layer = LedgerRpcs.toLayer({
  "ledger.account.create": (input) => Internal.withAccounts((accounts) => accounts.create(input)),
  "ledger.account.get": ({ id }) => Internal.withAccounts((accounts) => accounts.get(id)),
  "ledger.account.list": Internal.findAccounts,
  "ledger.account.update": ({ id, input, version: at }) =>
    Internal.withAccounts((accounts) => accounts.update(id, input, at)),
  "ledger.account.archive": ({ id, version: at }) =>
    Internal.withAccounts((accounts) => accounts.archive(id, at)),
  "ledger.account.restore": ({ id, version: at }) =>
    Internal.withAccounts((accounts) => accounts.restore(id, at)),
  "ledger.account.activity": ({ id, input }) =>
    Internal.withBalances((balances) => balances.activity(id, input)),
  "ledger.account.trial-balance": (input) =>
    Internal.withBalances((balances) => balances.trialBalance(input)),
  "ledger.journal.create": (input) => Internal.withJournals((journals) => journals.create(input)),
  "ledger.journal.get": ({ id }) => Internal.withJournals((journals) => journals.get(id)),
  "ledger.journal.list": Internal.findJournals,
  "ledger.journal.update": ({ id, input, version: at }) =>
    Internal.withJournals((journals) => journals.update(id, input, at)),
  "ledger.journal.post": ({ id, version: at }) =>
    Internal.withJournals((journals) => journals.post(id, at)),
  "ledger.journal.cancel": ({ id, version: at }) =>
    Internal.withJournals((journals) => journals.cancel(id, at)),
  "ledger.journal.reverse": ({ id, input, version: at }) =>
    Internal.withJournals((journals) => journals.reverse(id, input, at)),
});
