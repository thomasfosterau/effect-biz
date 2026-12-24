/** The arithmetic of journals, in whole minor units of one currency. */

import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as BigInt from "effect/BigInt";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as BizError from "../../BizError.js";
import * as Currency from "../../Currency.js";
import * as Money from "../../Money.js";
import type * as Account from "../Account.js";
import type * as Journal from "../Journal.js";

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
  Arr.reduce(lines, HashMap.empty<Account.AccountId, Sums>(), (so, { accountId, side, amount }) =>
    HashMap.modifyAt(so, accountId, (before) =>
      Option.some(
        plus(
          Option.getOrElse(before, () => nothing),
          onSide(side, exactMinor(amount)),
        ),
      ),
    ),
  );

/** The violation of lines that cannot be posted as they are, if any. */
export const checkBalance = (
  lines: ReadonlyArray<Journal.Line>,
): Result.Result<void, BizError.BusinessRuleViolation> =>
  Result.flatMap(
    Result.all(
      Arr.map(lines, ({ side, amount }) =>
        Result.map(minorOf(amount), (minor) => onSide(side, minor)),
      ),
    ),
    (each) => {
      const { debit, credit } = Arr.reduce(each, nothing, plus);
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
  Arr.map(lines, (line) => ({ ...line, side: line.side === "debit" ? "credit" : "debit" }));
