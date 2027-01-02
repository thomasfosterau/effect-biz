/**
 * Which accounts a company's modules post to: a list of rules, each of which
 * gives the account of a purpose, such as `inventory.stock`, for everything
 * or only for what meets its conditions.
 *
 * A module names its purposes, and says at each posting what it knows of what
 * is posted: the {@link Facts}. Of the rules that match, the one that is
 * about the first of {@link precedence} wins, so there is always one answer
 * and a reason for it.
 *
 * See {@link resolve} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type * as BizError from "../BizError.js";
import * as Revision from "../Revision.js";
import * as Tenancy from "../Tenancy.js";
import * as Account from "./Account.js";
import { violation } from "./Rules.js";

/** The entity kind of a company's account mapping in events, errors and policies: it is by the company's id. */
export const ENTITY = "AccountMapping";

/** The most rules that a company has. */
export const maxRules = 1000;

/** What an account is for, as the module that posts to it names it: `inventory.stock`. */
export const Purpose = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/),
  Schema.isMaxLength(100),
)
  .pipe(Schema.brand("PostingPurpose"))
  .annotate({
    identifier: "PostingPurpose",
    title: "Purpose",
    description: "What an account is for: a module, a dot, and what it is there",
  });

/** What an account is for. */
export type Purpose = typeof Purpose.Type;

const value = Schema.optionalKey(
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200)),
);

/**
 * What is known of something that is posted. A rule's conditions are the same:
 * each says what one of them has to be.
 */
export const Facts = Schema.Struct({
  /** A tax code, by its `code`. */
  taxCode: value,
  /** A pay item, by its id or code. */
  payItem: value,
  /** A category of expenses. */
  expenseCategory: value,
  /** A product's category in the accounts, its `accountCategory`. */
  productCategory: value,
  /** A customer's or supplier's category in the accounts, its profile's `accountCategory`. */
  partyCategory: value,
  /** A department, by its id. */
  department: value,
  /** A warehouse, by its id. */
  warehouse: value,
  /** How a payment moved, such as `card`. */
  paymentMethod: value,
  /** The kind of document it is posted for, such as `StockReceipt`. */
  documentType: value,
});

/** What is known of something that is posted. */
export type Facts = typeof Facts.Type;

/**
 * The facts in the order that they count: of two rules that match, the one
 * with a condition on the first of these that only one of them has wins.
 */
export const precedence: ReadonlyArray<keyof Facts> = [
  "taxCode",
  "payItem",
  "expenseCategory",
  "productCategory",
  "partyCategory",
  "department",
  "warehouse",
  "paymentMethod",
  "documentType",
];

/**
 * One fact, if it is known, to spread among others.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as AccountMapping from "@thomasfosterau/effect-biz/ledger/AccountMapping";
 *
 * console.log(AccountMapping.factOf("partyCategory", Option.some("related-party")));
 * // { partyCategory: "related-party" }
 * console.log(AccountMapping.factOf("partyCategory", Option.none())); // {}
 * ```
 */
export const factOf = (name: keyof Facts, known: Option.Option<string>): Facts =>
  Option.match(known, { onNone: () => ({}), onSome: (each) => ({ [name]: each }) });

/** The account that something of a purpose is posted to. */
export const Rule = Schema.Struct({
  /** What the account is for. */
  purpose: Purpose,
  /** What it is only for: every condition has to hold, and none is for everything. */
  when: Facts,
  /** The account. */
  accountId: Account.AccountId,
});

/** The account that something of a purpose is posted to. */
export type Rule = typeof Rule.Type;

/** Which accounts a company's modules post to. There is one rule for a purpose and its conditions. */
export class AccountMapping extends Schema.Class<AccountMapping, { readonly brand: unique symbol }>(
  "@effect-biz/ledger/AccountMapping/AccountMapping",
)({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** Its rules. */
  rules: Schema.Array(Rule),
  /** The state it was read at, if the provider compares them. */
  revision: Schema.OptionFromNullOr(Revision.Revision),
}) {}

/** A rule to set: for everything of its purpose, unless it has conditions. */
export const RuleInput = Schema.Struct({
  ...Rule.fields,
  when: Schema.optionalKey(Facts),
});

/** A rule to set. */
export type RuleInput = typeof RuleInput.Type;

/** Rules to set, each in place of the one with the same purpose and conditions. */
export const SetInput = Schema.Struct({
  /** The rules. */
  rules: Schema.Array(RuleInput).check(Schema.isMinLength(1), Schema.isMaxLength(maxRules)),
});

/** Rules to set. */
export type SetInput = typeof SetInput.Type;

/** Rules to take away, by purpose and conditions. */
export const RemoveInput = Schema.Struct({
  /** Which rules. */
  rules: Schema.Array(Schema.Struct({ purpose: Purpose, when: Schema.optionalKey(Facts) })).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(maxRules),
  ),
});

/** Rules to take away. */
export type RemoveInput = typeof RemoveInput.Type;

/** What an account is wanted for. */
export const ResolveInput = Schema.Struct({
  /** What it is for. */
  purpose: Purpose,
  /** What is known of what is posted: nothing unless given. */
  facts: Schema.optionalKey(Facts),
});

/** What an account is wanted for. */
export type ResolveInput = typeof ResolveInput.Type;

/** The account that a mapping gives, and why. */
export const Resolution = Schema.Struct({
  /** The account. */
  accountId: Account.AccountId,
  /** The rule that gives it. */
  rule: Rule,
  /** The rules that match as well, in the order that they would have been taken. */
  passedOver: Schema.Array(Rule),
});

/** The account that a mapping gives, and why. */
export type Resolution = typeof Resolution.Type;

/** What is wrong with a purpose that a module posts for. */
export const Problem = Schema.Literals([
  /** No rule is for it. */
  "no-rule",
  /** Every rule for it has conditions, so what meets none has no account. */
  "no-rule-for-the-rest",
  /** The account of a rule is not in the ledger. */
  "unknown-account",
  /** The account of a rule is archived. */
  "account-archived",
  /** The account of a rule is a group. */
  "account-is-group",
  /** The account of a rule is of a kind that the module does not post this to. */
  "other-kind",
]);

/** What is wrong with a purpose that a module posts for. */
export type Problem = typeof Problem.Type;

/** What a module posts to an account for. */
export const Need = Schema.Struct({
  /** The module. */
  module: Schema.NonEmptyString,
  /** What the account is for. */
  purpose: Purpose,
  /** The kinds of account that it may be. */
  kinds: Schema.NonEmptyArray(Account.Kind),
  /** Whether a company may go without: what is posted only by those that do something special. */
  isOptional: Schema.Boolean,
});

/** What a module posts to an account for. */
export type Need = typeof Need.Type;

/** Whether a purpose has the accounts that it needs. */
export const ReadinessLine = Schema.Struct({
  ...Need.fields,
  /** Whether a module can post for it: an optional one with no rules is not in the way. */
  isReady: Schema.Boolean,
  /** What is wrong, with the account that it is wrong with. */
  problems: Schema.Array(
    Schema.Struct({
      problem: Problem,
      accountId: Schema.OptionFromNullOr(Account.AccountId),
    }),
  ),
});

/** Whether a purpose has the accounts that it needs. */
export type ReadinessLine = typeof ReadinessLine.Type;

/** Whether a company's modules can post. */
export const Readiness = Schema.Struct({
  /** Whether every purpose is ready. */
  isReady: Schema.Boolean,
  /** Each purpose of each module. */
  lines: Schema.Array(ReadinessLine),
});

/** Whether a company's modules can post. */
export type Readiness = typeof Readiness.Type;

/** Whose readiness is wanted. */
export const ReadinessInput = Schema.Struct({
  /** The module: every one unless given. */
  module: Schema.optionalKey(Schema.NonEmptyString),
});

/** Whose readiness is wanted. */
export type ReadinessInput = typeof ReadinessInput.Type;

type Named = RemoveInput["rules"][number];

const isSame = (left: Named, right: Named): boolean =>
  left.purpose === right.purpose && Equal.equals(left.when ?? {}, right.when ?? {});

/** The rules without some of them. */
export const removed = (
  rules: ReadonlyArray<Rule>,
  { rules: gone }: RemoveInput,
): ReadonlyArray<Rule> =>
  Array.filter(rules, (rule) => !Array.some(gone, (each) => isSame(rule, each)));

/** The rules with some set. Of two that are for the same, the last counts. */
export const set = (
  rules: ReadonlyArray<Rule>,
  { rules: given }: SetInput,
): Result.Result<ReadonlyArray<Rule>, BizError.BusinessRuleViolation> => {
  const next = Array.reduce(given, rules, (all, { purpose, accountId, when = {} }) => [
    ...removed(all, { rules: [{ purpose, when }] }),
    { purpose, when, accountId },
  ]);
  return next.length > maxRules
    ? Result.fail(
        violation("too-many-rules", `A company has at most ${maxRules} rules for its accounts`),
      )
    : Result.succeed(next);
};

/** What some facts or conditions say, in the order that they count. */
const stated = (facts: Facts): ReadonlyArray<readonly [keyof Facts, string]> =>
  Array.flatMap(precedence, (name) => {
    const each = facts[name];
    return each === undefined ? [] : [[name, each] as const];
  });

const matches =
  ({ purpose, facts = {} }: ResolveInput) =>
  (rule: Rule): boolean =>
    rule.purpose === purpose &&
    Array.every(stated(rule.when), ([name, each]) => each === facts[name]);

/** Which facts a rule is about, so that the one that wins comes first. */
const byPrecedence = O.mapInput(O.flip(O.String), ({ when }: Rule) =>
  Array.join(
    Array.map(precedence, (name) => (when[name] === undefined ? "0" : "1")),
    "",
  ),
);

/**
 * The account for something that is posted: that of the rule that matches and
 * comes first by {@link precedence}. With none, it is a
 * `ledger.account-mapping-missing`.
 *
 * @example
 * ```ts
 * import { Result } from "effect";
 * import * as Account from "@thomasfosterau/effect-biz/ledger/Account";
 * import * as AccountMapping from "@thomasfosterau/effect-biz/ledger/AccountMapping";
 *
 * const purpose = AccountMapping.Purpose.make("inventory.stock");
 * const rules = [
 *   { purpose, when: {}, accountId: Account.AccountId.make("stock") },
 *   { purpose, when: { productCategory: "wine" }, accountId: Account.AccountId.make("cellar") },
 * ];
 *
 * const accountFor = (productCategory: string) =>
 *   Result.map(
 *     AccountMapping.resolve(rules, { purpose, facts: { productCategory } }),
 *     ({ accountId }) => accountId,
 *   );
 *
 * console.log(Result.getOrThrow(accountFor("wine")), Result.getOrThrow(accountFor("bread")));
 * // cellar stock
 * ```
 */
export const resolve = (
  rules: ReadonlyArray<Rule>,
  input: ResolveInput,
): Result.Result<Resolution, BizError.BusinessRuleViolation> =>
  Array.match(Array.sort(Array.filter(rules, matches(input)), byPrecedence), {
    onEmpty: () => {
      const { purpose, facts = {} } = input;
      const known = Array.join(
        Array.map(stated(facts), ([name, each]) => `${name} ${each}`),
        ", ",
      );
      return Result.fail(
        violation(
          "account-mapping-missing",
          `No account is mapped for ${purpose}${String.isNonEmpty(known) ? ` (${known})` : ""}`,
          { purpose, ...facts },
        ),
      );
    },
    onNonEmpty: ([rule, ...passedOver]) =>
      Result.succeed({ accountId: rule.accountId, rule, passedOver }),
  });

/** What is wrong with an account, for a rule of a purpose. */
const problemWith = (
  { kinds }: Pick<Need, "kinds">,
  account: Option.Option<Account.Account>,
): Option.Option<Problem> =>
  Option.match(account, {
    onNone: () => Option.some("unknown-account"),
    onSome: ({ isArchived, isGroup, kind }) => {
      if (isArchived) return Option.some("account-archived");
      if (isGroup) return Option.some("account-is-group");
      return Array.contains(kinds, kind) ? Option.none() : Option.some("other-kind");
    },
  });

/**
 * Whether a mapping gives every module the accounts it needs. Each purpose
 * needs a rule with no conditions, as only that one covers what nobody has
 * thought of yet. `known` are the accounts that the rules name.
 */
export const readinessOf = (
  rules: ReadonlyArray<Rule>,
  needs: ReadonlyArray<Need>,
  known: ReadonlyArray<Account.Account>,
): Readiness => {
  const lines = Array.map(needs, (need): ReadinessLine => {
    const own = Array.filter(rules, ({ purpose }) => purpose === need.purpose);
    const isForAll = Array.some(own, ({ when }) => Array.isReadonlyArrayEmpty(stated(when)));
    const uncovered: ReadonlyArray<Problem> = isForAll
      ? []
      : [Array.isReadonlyArrayEmpty(own) ? "no-rule" : "no-rule-for-the-rest"];
    const broken = Array.flatMap(
      Array.dedupe(Array.map(own, ({ accountId }) => accountId)),
      (accountId) =>
        Array.map(
          Option.toArray(
            problemWith(
              need,
              Array.findFirst(known, ({ id }) => id === accountId),
            ),
          ),
          (problem) => ({ problem, accountId: Option.some(accountId) }),
        ),
    );
    return {
      ...need,
      isReady: Array.isReadonlyArrayEmpty(broken) && (need.isOptional || isForAll),
      problems: [
        ...Array.map(uncovered, (problem) => ({ problem, accountId: Option.none() })),
        ...broken,
      ],
    };
  });
  return { isReady: Array.every(lines, ({ isReady }) => isReady), lines };
};

/** Refuses a rule whose account is not of a kind that some module posts its purpose to. */
export const checkKinds = (
  { rules }: SetInput,
  needs: ReadonlyArray<Need>,
  known: ReadonlyArray<Account.Account>,
): Result.Result<void, BizError.BusinessRuleViolation> => {
  const wrong = Array.findFirst(rules, ({ purpose, accountId }) =>
    Array.some(
      needs,
      (need) =>
        need.purpose === purpose &&
        Array.some(known, ({ id, kind }) => id === accountId && !Array.contains(need.kinds, kind)),
    ),
  );
  return Option.match(wrong, {
    onNone: () => Result.void,
    onSome: ({ purpose, accountId }) =>
      Result.fail(
        violation("other-kind", `The account is not of a kind that ${purpose} is posted to`, {
          purpose,
          accountId,
        }),
      ),
  });
};
