/**
 * The ledger over `effect/rpc`: the chart of accounts, the journals, what
 * they come to, which periods are closed, and which accounts modules post to,
 * for the current company. What only modules may do, `JournalRecorder`, is not
 * served.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Api from "../Api.js";
import * as Revision from "../Revision.js";
import * as Account from "./Account.js";
import * as AccountMapping from "./AccountMapping.js";
import * as Balance from "./Balance.js";
import * as FinancialStatement from "./FinancialStatement.js";
import * as Internal from "./internal/api.js";
import * as Journal from "./Journal.js";
import * as Period from "./Period.js";

const error = Api.Errors;

/** The revision the caller read, or none to change whatever there is. */
const readAt = Schema.optionalKey(Revision.Revision);

/** A command on the company's books. */
const booksCommand = <const Name extends string, Input extends Schema.Top>(
  name: Name,
  input: Input,
) => Rpc.make(name, { payload: { input, revision: readAt }, success: Period.Books, error });

/** A command on the company's account mapping. */
const mappingCommand = <const Name extends string, Input extends Schema.Top>(
  name: Name,
  input: Input,
) =>
  Rpc.make(name, {
    payload: { input, revision: readAt },
    success: AccountMapping.AccountMapping,
    error,
  });

/** The commands and queries of `Accounts`, `AccountMappings`, `Balances`, `FinancialStatements`, `Journals` and `Periods`. */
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
    payload: { id: Account.AccountId, input: Account.UpdateInput, revision: readAt },
    success: Account.Account,
    error,
  }),
  Rpc.make("account.archive", {
    payload: { id: Account.AccountId, revision: readAt },
    success: Account.Account,
    error,
  }),
  Rpc.make("account.restore", {
    payload: { id: Account.AccountId, revision: readAt },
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
  Rpc.make("account.by-dimension", {
    payload: Balance.ByDimensionInput,
    success: Balance.ByDimension,
    error,
  }),
  Rpc.make("account.profit-and-loss", {
    payload: FinancialStatement.ProfitAndLossInput,
    success: FinancialStatement.ProfitAndLoss,
    error,
  }),
  Rpc.make("account.balance-sheet", {
    payload: FinancialStatement.BalanceSheetInput,
    success: FinancialStatement.BalanceSheet,
    error,
  }),
  Rpc.make("account.cash-flow", {
    payload: FinancialStatement.CashFlowInput,
    success: FinancialStatement.CashFlowStatement,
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
    payload: { id: Journal.JournalId, input: Journal.UpdateInput, revision: readAt },
    success: Journal.Journal,
    error,
  }),
  Rpc.make("journal.post", {
    payload: { id: Journal.JournalId, revision: readAt },
    success: Journal.Journal,
    error,
  }),
  Rpc.make("journal.cancel", {
    payload: { id: Journal.JournalId, revision: readAt },
    success: Journal.Journal,
    error,
  }),
  Rpc.make("journal.reverse", {
    payload: {
      id: Journal.JournalId,
      input: Schema.optionalKey(Journal.ReverseInput),
      revision: readAt,
    },
    success: Journal.Journal,
    error,
  }),
  Rpc.make("books.get", { success: Period.Books, error }),
  Rpc.make("books.year", { payload: Period.YearInput, success: Period.Year, error }),
  Rpc.make("books.waiting", {
    payload: Period.UpToInput,
    success: Schema.Array(Period.Waiting),
    error,
  }),
  booksCommand("books.configure", Period.ConfigureInput),
  booksCommand("books.close", Period.UpToInput),
  booksCommand("books.reopen", Period.OnwardInput),
  booksCommand("books.lock", Period.UpToInput),
  booksCommand("books.unlock", Period.OnwardInput),
  booksCommand("books.close-year", Period.EndsOnInput),
  booksCommand("books.reopen-year", Period.EndsOnInput),
  Rpc.make("mapping.get", { success: AccountMapping.AccountMapping, error }),
  mappingCommand("mapping.set", AccountMapping.SetInput),
  mappingCommand("mapping.remove", AccountMapping.RemoveInput),
  Rpc.make("mapping.resolve", {
    payload: AccountMapping.ResolveInput,
    success: AccountMapping.Resolution,
    error,
  }),
  Rpc.make("mapping.readiness", {
    payload: AccountMapping.ReadinessInput,
    success: AccountMapping.Readiness,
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
  "ledger.account.update": ({ id, input, revision }) =>
    Internal.withAccounts((accounts) => accounts.update(id, input, revision)),
  "ledger.account.archive": ({ id, revision }) =>
    Internal.withAccounts((accounts) => accounts.archive(id, revision)),
  "ledger.account.restore": ({ id, revision }) =>
    Internal.withAccounts((accounts) => accounts.restore(id, revision)),
  "ledger.account.activity": ({ id, input }) =>
    Internal.withBalances((balances) => balances.activity(id, input)),
  "ledger.account.trial-balance": (input) =>
    Internal.withBalances((balances) => balances.trialBalance(input)),
  "ledger.account.by-dimension": (input) =>
    Internal.withBalances((balances) => balances.byDimension(input)),
  "ledger.account.profit-and-loss": (input) =>
    Internal.withStatements((statements) => statements.profitAndLoss(input)),
  "ledger.account.balance-sheet": (input) =>
    Internal.withStatements((statements) => statements.balanceSheet(input)),
  "ledger.account.cash-flow": (input) =>
    Internal.withStatements((statements) => statements.cashFlow(input)),
  "ledger.journal.create": (input) => Internal.withJournals((journals) => journals.create(input)),
  "ledger.journal.get": ({ id }) => Internal.withJournals((journals) => journals.get(id)),
  "ledger.journal.list": Internal.findJournals,
  "ledger.journal.update": ({ id, input, revision }) =>
    Internal.withJournals((journals) => journals.update(id, input, revision)),
  "ledger.journal.post": ({ id, revision }) =>
    Internal.withJournals((journals) => journals.post(id, revision)),
  "ledger.journal.cancel": ({ id, revision }) =>
    Internal.withJournals((journals) => journals.cancel(id, revision)),
  "ledger.journal.reverse": ({ id, input, revision }) =>
    Internal.withJournals((journals) => journals.reverse(id, input, revision)),
  "ledger.books.get": () => Internal.withPeriods((periods) => periods.books),
  "ledger.books.year": (input) => Internal.withPeriods((periods) => periods.year(input)),
  "ledger.books.waiting": (input) => Internal.withPeriods((periods) => periods.waiting(input)),
  "ledger.books.configure": ({ input, revision }) =>
    Internal.withPeriods((periods) => periods.configure(input, revision)),
  "ledger.books.close": ({ input, revision }) =>
    Internal.withPeriods((periods) => periods.close(input, revision)),
  "ledger.books.reopen": ({ input, revision }) =>
    Internal.withPeriods((periods) => periods.reopen(input, revision)),
  "ledger.books.lock": ({ input, revision }) =>
    Internal.withPeriods((periods) => periods.lock(input, revision)),
  "ledger.books.unlock": ({ input, revision }) =>
    Internal.withPeriods((periods) => periods.unlock(input, revision)),
  "ledger.books.close-year": ({ input, revision }) =>
    Internal.withPeriods((periods) => periods.closeYear(input, revision)),
  "ledger.books.reopen-year": ({ input, revision }) =>
    Internal.withPeriods((periods) => periods.reopenYear(input, revision)),
  "ledger.mapping.get": () => Internal.withMappings((mappings) => mappings.mapping),
  "ledger.mapping.set": ({ input, revision }) =>
    Internal.withMappings((mappings) => mappings.set(input, revision)),
  "ledger.mapping.remove": ({ input, revision }) =>
    Internal.withMappings((mappings) => mappings.remove(input, revision)),
  "ledger.mapping.resolve": (input) => Internal.withMappings((mappings) => mappings.resolve(input)),
  "ledger.mapping.readiness": (input) =>
    Internal.withMappings((mappings) => mappings.readiness(input)),
});
