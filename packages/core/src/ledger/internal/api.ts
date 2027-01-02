/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * call of a service as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as Account from "../Account.js";
import * as AccountMappings from "../AccountMappings.js";
import * as Accounts from "../Accounts.js";
import * as Balances from "../Balances.js";
import * as FinancialStatements from "../FinancialStatements.js";
import * as Journal from "../Journal.js";
import * as Journals from "../Journals.js";
import * as Periods from "../Periods.js";

const { fields: accountFields } = Account.Account;

/** What a list of accounts may be filtered and sorted by. */
export const ListAccounts = Api.listRequest({
  filter: {
    code: accountFields.code,
    kind: accountFields.kind,
    isGroup: accountFields.isGroup,
    isControl: accountFields.isControl,
  },
  range: {},
  sort: ["code", "name"],
});

const { fields: journalFields } = Journal.Journal;

/** What a list of journals may be filtered and sorted by. */
export const ListJournals = Api.listRequest({
  filter: { status: journalFields.status },
  range: { date: journalFields.date },
  sort: ["date"],
});

/** A list of journals, with every condition a caller can write down. */
export const SearchJournals = Schema.Struct({
  ...ListJournals.fields,
  holding: Schema.optionalKey(
    Schema.Struct({
      accountIds: Schema.optionalKey(Schema.Array(Account.AccountId)),
      sourceIds: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
      reversesIds: Schema.optionalKey(Schema.Array(Journal.JournalId)),
    }),
  ),
});

/** A list of journals. */
export type SearchJournals = typeof SearchJournals.Type;

/** Runs a call of `Accounts` as the caller. */
export const withAccounts = <A, E extends BizError.BizError, R>(
  call: (accounts: Accounts.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Accounts.Accounts.use(call));

/** Runs a call of `Journals` as the caller. */
export const withJournals = <A, E extends BizError.BizError, R>(
  call: (journals: Journals.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Journals.Journals.use(call));

/** Runs a call of `Balances` as the caller. */
export const withBalances = <A, E extends BizError.BizError, R>(
  call: (balances: Balances.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Balances.Balances.use(call));

/** Runs a call of `FinancialStatements` as the caller. */
export const withStatements = <A, E extends BizError.BizError, R>(
  call: (statements: FinancialStatements.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(FinancialStatements.FinancialStatements.use(call));

/** Runs a call of `Periods` as the caller. */
export const withPeriods = <A, E extends BizError.BizError, R>(
  call: (periods: Periods.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Periods.Periods.use(call));

/** Runs a call of `AccountMappings` as the caller. */
export const withMappings = <A, E extends BizError.BizError, R>(
  call: (mappings: AccountMappings.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(AccountMappings.AccountMappings.use(call));

/** Runs a list of accounts. */
export const findAccounts = ({ query, page }: typeof ListAccounts.Type) =>
  withAccounts((accounts) => accounts.find(query, page));

/** Runs a list of journals. */
export const findJournals = ({ query, page, holding }: SearchJournals) =>
  withJournals((journals) => journals.find({ ...query, ...holding }, page));
