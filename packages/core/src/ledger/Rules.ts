/**
 * What is true of every ledger, whoever keeps it: what an account may be,
 * what a journal may post, and how journals add up, in whole minor units of
 * one currency. A provider that keeps a ledger itself applies these; one that
 * passes it on to somebody else's leaves to them what they check.
 *
 * See {@link checkBalance} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as BigInt from "effect/BigInt";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as String from "effect/String";
import * as BizError from "../BizError.js";
import type * as CalendarDate from "../CalendarDate.js";
import * as Currency from "../Currency.js";
import * as DimensionSet from "../DimensionSet.js";
import * as Money from "../Money.js";
import * as Account from "./Account.js";
import type * as Journal from "./Journal.js";

/** A rule of the module that a command would break. */
export const violation = (
  code: string,
  reason: string,
  details?: Readonly<Record<string, string>>,
): BizError.BusinessRuleViolation =>
  new BizError.BusinessRuleViolation({
    code: `ledger.${code}`,
    reason,
    details: Option.fromUndefinedOr(details),
  });

/**
 * More than any line is, so that a database adds up nine thousand of the
 * largest in 64 bits.
 */
const tooMuch = 1_000_000_000_000_000n;

/** The most that one line of a journal comes to, in minor units. */
export const mostMinor = tooMuch - 1n;

/** What a line comes to, or why it cannot be posted. */
const minorOf = (amount: Money.Money): Result.Result<bigint, BizError.BusinessRuleViolation> =>
  Result.flatMap(Money.toMinorUnits(amount), (minor) => {
    if (minor <= 0n) {
      return Result.fail(violation("no-amount", "A line of a journal comes to more than zero"));
    }
    return minor < tooMuch
      ? Result.succeed(minor)
      : Result.fail(
          violation(
            "amount-too-large",
            "A line of a journal comes to less than 10^15 of the smallest unit of its currency",
          ),
        );
  });

/** What was debited and credited. */
export interface Sums {
  /** The debits, in minor units. */
  readonly debit: bigint;
  /** The credits, in minor units. */
  readonly credit: bigint;
}

/** Nothing debited or credited. */
export const nothing: Sums = { debit: 0n, credit: 0n };

/** Two sums, added up. */
export const plus = (left: Sums, right: Sums): Sums => ({
  debit: left.debit + right.debit,
  credit: left.credit + right.credit,
});

/** An amount on one side. */
const onSide = (side: Journal.Side, minor: bigint): Sums =>
  side === "debit" ? { debit: minor, credit: 0n } : { debit: 0n, credit: minor };

/** The debits less the credits, as money: less than zero when there is more credit. */
export const balanceOf = ({ debit, credit }: Sums, currency: Currency.CurrencyCode): Money.Money =>
  Money.fromMinorUnits(debit - credit, currency);

/** What is left over on each side of an account, one of which is zero. */
export const net = ({ debit, credit }: Sums): Sums => ({
  debit: BigInt.max(debit - credit, 0n),
  credit: BigInt.max(credit - debit, 0n),
});

/** An amount in whole minor units. `checkBalance` found it to be so when its journal was posted. */
const exactMinor = ({ amount, currency }: Money.Money): bigint =>
  BigDecimal.scale(amount, Currency.minorUnits(currency)).value;

/** What a posted journal comes to in each account. */
export const sumsOf = (
  lines: ReadonlyArray<Journal.Line>,
): HashMap.HashMap<Account.AccountId, Sums> =>
  Array.reduce(lines, HashMap.empty<Account.AccountId, Sums>(), (so, { accountId, side, amount }) =>
    HashMap.modifyAt(so, accountId, (before) =>
      Option.some(
        plus(
          Option.getOrElse(before, () => nothing),
          onSide(side, exactMinor(amount)),
        ),
      ),
    ),
  );

/** What lines with the same dimensions come to in one account. */
export interface Dimensioned extends Sums {
  /** The account. */
  readonly accountId: Account.AccountId;
  /** The dimensions, of which there is at least one. */
  readonly dimensions: DimensionSet.DimensionSet;
}

/** What a posted journal comes to in each account, apart by its lines' dimensions. Lines with none are left out. */
export const dimensionedSumsOf = (lines: ReadonlyArray<Journal.Line>): ReadonlyArray<Dimensioned> =>
  Array.map(
    Record.values(
      Array.groupBy(
        Array.filter(lines, ({ dimensions }) => !Record.isEmptyReadonlyRecord(dimensions)),
        ({ accountId, dimensions }) => `${DimensionSet.keyOf(dimensions)} ${accountId}`,
      ),
    ),
    (same) => {
      const { accountId, dimensions } = Array.headNonEmpty(same);
      const sums = Array.map(same, ({ side, amount }) => onSide(side, exactMinor(amount)));
      return { accountId, dimensions, ...Array.reduce(sums, nothing, plus) };
    },
  );

/** What was posted to an account with a value of a dimension, or with none of it. */
export interface Valued extends Sums {
  /** The account. */
  readonly accountId: Account.AccountId;
  /** The value. */
  readonly valueId: Option.Option<DimensionSet.ValueId>;
}

/**
 * What was posted to each account by the values of a dimension: what has none
 * is what the others leave of all that was posted to it.
 */
export const byValue = (
  /** All that was posted to each account. */
  all: ReadonlyArray<Omit<Valued, "valueId">>,
  /** What of it has a value. */
  valued: ReadonlyArray<Valued>,
): ReadonlyArray<Valued> => [
  ...valued,
  ...Array.map(all, ({ accountId, debit, credit }) => {
    const some = Array.reduce(
      Array.filter(valued, (each) => each.accountId === accountId),
      nothing,
      plus,
    );
    return {
      accountId,
      valueId: Option.none(),
      debit: debit - some.debit,
      credit: credit - some.credit,
    };
  }),
];

/**
 * Refuses lines that cannot be posted as they are: none, one that comes to
 * nothing, or debits that are not equal to the credits.
 *
 * @example
 * ```ts
 * import * as Result from "effect/Result";
 * import * as Rules from "@thomasfosterau/effect-biz/ledger/Rules";
 *
 * console.log(Result.isFailure(Rules.checkBalance([]))); // true
 * ```
 */
export const checkBalance = (
  lines: ReadonlyArray<Journal.Line>,
): Result.Result<void, BizError.BusinessRuleViolation> =>
  Result.flatMap(
    Result.all(
      Array.map(lines, ({ side, amount }) =>
        Result.map(minorOf(amount), (minor) => onSide(side, minor)),
      ),
    ),
    (each) => {
      const { debit, credit } = Array.reduce(each, nothing, plus);
      if (debit === 0n) return Result.fail(violation("no-lines", "A journal has lines to post"));
      return debit === credit
        ? Result.void
        : Result.fail(
            violation("unbalanced", "The debits of a journal are equal to its credits", {
              debit: `${debit}`,
              credit: `${credit}`,
            }),
          );
    },
  );

/** The lines that take others back. */
export const opposite = (lines: ReadonlyArray<Journal.Line>): ReadonlyArray<Journal.Line> =>
  Array.map(lines, (line) => ({ ...line, side: line.side === "debit" ? "credit" : "debit" }));

/** What the rules of an account look at. */
export type Placed = Pick<
  Account.Account,
  "id" | "code" | "kind" | "parentId" | "isGroup" | "isControl" | "cashFlow"
>;

/** What a rule comes to: nothing, or why a command is refused. */
export type Checked<E = never> = Result.Result<void, BizError.BusinessRuleViolation | E>;

/** Refuses a command that breaks a rule. */
export const refuseIf = (
  isRefused: boolean,
  code: string,
  reason: string,
  details?: Readonly<Record<string, string>>,
): Checked => (isRefused ? Result.fail(violation(code, reason, details)) : Result.void);

/** Refuses a group that is not one for the account. */
const checkParent = (
  { id, kind }: Placed,
  parentId: Account.AccountId,
  all: ReadonlyArray<Account.Account>,
): Checked =>
  Result.gen(function* () {
    const details = { accountId: id, parentId };
    const parent = yield* Result.fromOption(
      Array.findFirst(all, (each) => each.id === parentId),
      () => violation("unknown-account", "The company has no such account", details),
    );
    yield* refuseIf(!parent.isGroup, "not-a-group", "An account is only in a group", details);
    yield* refuseIf(
      parent.isArchived,
      "account-archived",
      "Nothing is put in an archived group",
      details,
    );
    yield* refuseIf(
      parent.kind !== kind,
      "other-kind",
      "An account is of the kind of its group",
      details,
    );
    yield* refuseIf(
      Account.isWithin(all, parentId, id),
      "account-within-itself",
      "A group is not within itself",
      details,
    );
  });

/** Refuses what no account of a company may be. `all` are the company's, archived ones too. */
export const checkAccount = (
  account: Placed,
  all: ReadonlyArray<Account.Account>,
): Checked<BizError.AlreadyExists> =>
  Result.gen(function* () {
    const { id, code, kind, parentId, isGroup, isControl, cashFlow } = account;
    yield* refuseIf(
      isGroup && isControl,
      "group-is-not-control",
      "Nothing posts to a group, so no module keeps it",
    );
    yield* refuseIf(
      isGroup && Option.isSome(cashFlow),
      "group-has-no-cash-flow",
      "Nothing posts to a group: the accounts in it say where a cash flow statement has them",
    );
    yield* refuseIf(
      Option.contains(cashFlow, "cash") && kind !== "asset" && kind !== "liability",
      "not-cash",
      "Only an asset or a liability, such as an overdraft, is cash",
    );
    const isTaken = Array.some(
      all,
      (each) => each.id !== id && String.toLowerCase(each.code) === String.toLowerCase(code),
    );
    yield* isTaken
      ? Result.fail(new BizError.AlreadyExists({ entity: Account.ENTITY, key: code }))
      : Result.void;
    if (Option.isSome(parentId)) yield* checkParent(account, parentId.value, all);
  });

/** Refuses to archive an account with something left in it, or a group with something active in it. */
export const checkArchiving = (
  { id }: Pick<Account.Account, "id">,
  all: ReadonlyArray<Account.Account>,
  posted: Sums,
): Checked =>
  Result.gen(function* () {
    yield* refuseIf(
      Array.some(all, (each) => Option.contains(each.parentId, id) && !each.isArchived),
      "group-not-empty",
      "There are accounts in the group still",
      { accountId: id },
    );
    yield* refuseIf(
      posted.debit !== posted.credit,
      "account-has-balance",
      "There is something left in the account",
      { accountId: id },
    );
  });

/**
 * Refuses lines on accounts that do not take them: groups, archived ones, and
 * for a person, control accounts. `known` are the company's accounts, or
 * those of them that the lines name.
 */
export const checkAccounts = (
  lines: ReadonlyArray<Pick<Journal.Line, "accountId">>,
  known: ReadonlyArray<Account.Account>,
  by: "person" | "module",
): Checked => {
  const accounts = HashMap.fromIterable(Array.map(known, (each) => [each.id, each] as const));
  const check = (accountId: Account.AccountId): Checked =>
    Result.gen(function* () {
      const details = { accountId };
      const { isArchived, isGroup, isControl } = yield* Result.fromOption(
        HashMap.get(accounts, accountId),
        () => violation("unknown-account", "The company has no such account", details),
      );
      yield* refuseIf(
        isArchived,
        "account-archived",
        "Nothing is posted to an archived account",
        details,
      );
      yield* refuseIf(isGroup, "account-is-group", "Nothing is posted to a group", details);
      yield* refuseIf(
        isControl && by === "person",
        "control-account",
        "Only the module that keeps the account posts to it",
        details,
      );
    });
  const named = Array.dedupe(Array.map(lines, ({ accountId }) => accountId));
  return Result.map(Result.all(Array.map(named, check)), () => undefined);
};

/** Refuses to take a journal back a second time, before its day, or when it takes another back itself. */
export const checkReversal = (
  { id, date, reversesId }: Pick<Journal.Journal, "id" | "date" | "reversesId">,
  { on, isReversed }: { readonly on: CalendarDate.CalendarDate; readonly isReversed: boolean },
): Checked =>
  Result.gen(function* () {
    const details = { journalId: id };
    yield* refuseIf(
      Option.isSome(reversesId),
      "is-a-reversal",
      "What takes a journal back is not taken back itself",
      details,
    );
    yield* refuseIf(isReversed, "already-reversed", "The journal was taken back before", details);
    yield* refuseIf(
      on < date,
      "reversed-before",
      "A journal is not taken back before the day it counts on",
      details,
    );
  });
