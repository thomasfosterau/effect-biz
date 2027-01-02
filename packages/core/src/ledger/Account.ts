/**
 * The accounts of a company's general ledger: its chart of accounts.
 *
 * An account is either a group, which holds other accounts of its kind, or
 * one that journals post to. Which of the two it is, and its kind, never
 * change: what was reported of it would.
 *
 * See {@link Account} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Id from "../Id.js";
import type * as Query from "../Query.js";
import * as Revision from "../Revision.js";
import * as Tenancy from "../Tenancy.js";

/** The entity kind of an account in events, errors and policies. */
export const ENTITY = "LedgerAccount";

/** An account's id, as the ledger's provider names it. */
export const AccountId = Id.opaque("LedgerAccountId");

/** An account's id. */
export type AccountId = typeof AccountId.Type;

/** What an account is called for short: `200`, `1-1100`. */
export const Code = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9]+([-_./][A-Za-z0-9]+)*$/),
  Schema.isMaxLength(50),
).annotate({
  identifier: "LedgerAccountCode",
  title: "Code",
  description: "Letters and digits, with -, _, . or / between them",
  examples: ["200", "1-1100"],
});

/** What an account is called for short. */
export type Code = typeof Code.Type;

/**
 * What an account keeps track of. The first three are the balance sheet's,
 * and the last two are the profit and loss's.
 */
export const Kind = Schema.Literals(["asset", "liability", "equity", "income", "expense"]);

/** What an account keeps track of. */
export type Kind = typeof Kind.Type;

/**
 * Where a cash flow statement counts what is posted to an account: as cash
 * itself, or as the kind of activity that the cash came from or went to.
 */
export const CashFlow = Schema.Literals(["cash", "operating", "investing", "financing"]);

/** Where a cash flow statement counts what is posted to an account. */
export type CashFlow = typeof CashFlow.Type;

const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/**
 * An account of a company's general ledger.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as Account from "@thomasfosterau/effect-biz/ledger/Account";
 *
 * console.log(Schema.is(Account.Code)("1-1100")); // true
 * ```
 */
export class Account extends Schema.Class<Account, { readonly brand: unique symbol }>(
  "@effect-biz/ledger/Account/Account",
)({
  /** Its id. */
  id: AccountId,
  /** The company whose ledger it is in. */
  companyId: Tenancy.CompanyId,
  /** Its short name, which no other of the company's has. */
  code: Code,
  /** What it is called. */
  name: Text,
  /** What it keeps track of. */
  kind: Kind,
  /** The group it is in. */
  parentId: Schema.OptionFromNullOr(AccountId),
  /** Whether it holds other accounts, and so takes no postings. */
  isGroup: Schema.Boolean,
  /**
   * Whether a module keeps it, as receivables are: it is posted to by
   * `Journals.record` alone, never by hand.
   */
  isControl: Schema.Boolean,
  /** Where a cash flow statement counts it, if the company said; {@link cashFlowOf} if it did not. */
  cashFlow: Schema.OptionFromNullOr(CashFlow),
  /** What it is for. */
  description: Schema.OptionFromNullOr(Text),
  /** Whether it is archived: nothing posts to it, and it changes no more until it is restored. */
  isArchived: Schema.Boolean,
  /** The state it was read at, if the provider compares them. */
  revision: Schema.OptionFromNullOr(Revision.Revision),
}) {}

/** Which of a company's accounts to find; archived ones only when `archived` asks for them. */
export type AccountQuery = Query.Query<
  Omit<Account, "id" | "companyId" | "isArchived" | "revision">
>;

/** What a new account is made of. */
export const CreateInput = Schema.Struct({
  /** Its short name. */
  code: Code,
  /** What it is called. */
  name: Text,
  /** What it keeps track of. */
  kind: Kind,
  /** The group it is in, of the same kind; in none unless given. */
  parentId: Schema.optionalKey(AccountId),
  /** Whether it holds other accounts: no unless given. */
  isGroup: Schema.optionalKey(Schema.Boolean),
  /** Whether only modules post to it: no unless given. */
  isControl: Schema.optionalKey(Schema.Boolean),
  /** Where a cash flow statement counts it: by its kind unless given. */
  cashFlow: Schema.optionalKey(CashFlow),
  /** What it is for. */
  description: Schema.optionalKey(Text),
});

/** What a new account is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of an account; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** Its short name. */
  code: Schema.optionalKey(Code),
  /** What it is called. */
  name: Schema.optionalKey(Text),
  /** The group it is in; `None` for none. */
  parentId: Schema.optionalKey(Schema.OptionFromNullOr(AccountId)),
  /** Whether only modules post to it. */
  isControl: Schema.optionalKey(Schema.Boolean),
  /** Where a cash flow statement counts it, of any year; `None` for by its kind. */
  cashFlow: Schema.optionalKey(Schema.OptionFromNullOr(CashFlow)),
  /** What it is for; `None` for nothing. */
  description: Schema.optionalKey(Schema.OptionFromNullOr(Text)),
});

/** What to change of an account. */
export type UpdateInput = typeof UpdateInput.Type;

/**
 * Where a cash flow statement counts an account: where the company said, or
 * else financing for equity and operating for the rest. Never cash unless the
 * company said so.
 */
export const cashFlowOf = ({ cashFlow, kind }: Pick<Account, "cashFlow" | "kind">): CashFlow =>
  Option.getOrElse(cashFlow, () => (kind === "equity" ? "financing" : "operating"));

/**
 * Whether an account is one of the groups that another is in, or is itself
 * that other. `accounts` are those of the company.
 */
export const isWithin = (
  accounts: ReadonlyArray<Pick<Account, "id" | "parentId">>,
  id: AccountId,
  groupId: AccountId,
): boolean => {
  const parents = HashMap.fromIterable(
    Array.map(accounts, (each) => [each.id, each.parentId] as const),
  );
  // Each step takes one off what is left, so that a circle ends too.
  const climb = (at: AccountId, left: number): boolean =>
    at === groupId ||
    (left > 0 &&
      Option.exists(Option.flatten(HashMap.get(parents, at)), (up) => climb(up, left - 1)));
  return climb(id, accounts.length);
};
