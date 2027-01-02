/**
 * Turns what a module posts into the lines of a journal: each part is looked
 * up in the company's account mapping, and what goes to the same side of the
 * same account, with the same dimensions, is added up.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import type * as BizError from "../BizError.js";
import * as Decimal from "../Decimal.js";
import * as DimensionSet from "../DimensionSet.js";
import type * as ExchangeRate from "../ExchangeRate.js";
import * as Money from "../Money.js";
import * as AccountMapping from "./AccountMapping.js";
import type * as Journal from "./Journal.js";

/** An amount for an account that is still to be looked up: a debit, or a credit when less than zero. */
export interface Part extends AccountMapping.ResolveInput {
  /** What it comes to in the company's base currency. */
  readonly amount: Money.Money;
  /** What it was in the document's own currency, when that is another, and the rate. */
  readonly original?: {
    /** The amount, with the same sign. */
    readonly amount: Money.Money;
    /** The rate, as it was on the document's day. */
    readonly rate: ExchangeRate.ExchangeRate;
  };
  /** What else it is told apart by, such as the cost centre of the document's line. */
  readonly dimensions?: DimensionSet.DimensionSet;
}

interface Resolved extends Pick<Journal.LineInput, "accountId" | "side"> {
  readonly part: Part;
}

const dimensionsOf = ({ part: { dimensions = DimensionSet.empty } }: Resolved) =>
  DimensionSet.keyOf(dimensions);

/** Debits first, then by account, then by dimensions. */
const inOrder = O.combineAll([
  O.mapInput(O.flip(O.String), ({ side }: Resolved) => side),
  O.mapInput(O.String, ({ accountId }: Resolved) => accountId),
  O.mapInput(O.String, dimensionsOf),
]);

const sumOf = (amounts: Array.NonEmptyReadonlyArray<Money.Money>) =>
  Money.make(
    BigDecimal.sumAll(Array.map(amounts, ({ amount }) => amount)),
    Array.headNonEmpty(amounts).currency,
  );

/** An amount on a side: nothing when it is of the other, as a cent of rounding may leave it. */
const onSide = (side: Journal.Side, { amount, currency }: Money.Money) =>
  Money.make(
    BigDecimal.isNegative(amount) === (side === "credit") ? BigDecimal.abs(amount) : Decimal.zero,
    currency,
  );

const lineOf = (same: Array.NonEmptyReadonlyArray<Resolved>): Journal.LineInput => {
  const { accountId, side, part } = Array.headNonEmpty(same);
  const line = {
    accountId,
    side,
    ...(part.dimensions !== undefined && { dimensions: part.dimensions }),
  };
  const base = onSide(side, sumOf(Array.map(same, (each) => each.part.amount)));
  if (part.original === undefined) return { ...line, amount: base };
  const { amount, rate } = part.original;
  const originals = sumOf(
    Array.map(same, (each) => each.part.original?.amount ?? Money.zero(amount.currency)),
  );
  return { ...line, amount: onSide(side, originals), rate, base };
};

/**
 * The lines of a journal for some parts, which balance when the parts add up
 * to zero. Parts that come to nothing are left out. The parts of a document in
 * another currency all have an `original`, in that currency and at one rate.
 *
 * A part that no rule of the mapping is for is a
 * `ledger.account-mapping-missing`.
 *
 * @example
 * ```ts
 * import { BigDecimal, Result } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Account from "@thomasfosterau/effect-biz/ledger/Account";
 * import * as AccountMapping from "@thomasfosterau/effect-biz/ledger/AccountMapping";
 * import * as JournalLines from "@thomasfosterau/effect-biz/ledger/JournalLines";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 *
 * const [owed, sold] = ["shop.owed", "shop.sold"].map((name) => AccountMapping.Purpose.make(name));
 * const aud = (amount: string) => Money.make(Decimal.make(amount), Currency.make("AUD"));
 *
 * const lines = JournalLines.make(
 *   [
 *     { purpose: owed, amount: aud("30") },
 *     { purpose: sold, amount: aud("-10") },
 *     { purpose: sold, amount: aud("-20") },
 *   ],
 *   [
 *     { purpose: owed, when: {}, accountId: Account.AccountId.make("receivable") },
 *     { purpose: sold, when: {}, accountId: Account.AccountId.make("sales") },
 *   ],
 * );
 *
 * for (const { side, accountId, amount } of Result.getOrThrow(lines)) {
 *   console.log(side, accountId, BigDecimal.format(amount.amount));
 * }
 * // debit receivable 30
 * // credit sales 30
 * ```
 */
export const make = (
  parts: ReadonlyArray<Part>,
  rules: ReadonlyArray<AccountMapping.Rule>,
): Result.Result<ReadonlyArray<Journal.LineInput>, BizError.BusinessRuleViolation> =>
  Result.map(
    Result.all(
      Array.map(
        Array.filter(parts, ({ amount: { amount } }) => !BigDecimal.isZero(amount)),
        (part) =>
          Result.map(AccountMapping.resolve(rules, part), ({ accountId }): Resolved => ({
            accountId,
            side: BigDecimal.isNegative(part.amount.amount) ? "credit" : "debit",
            part,
          })),
      ),
    ),
    (resolved) =>
      Array.match(resolved, {
        onEmpty: () => [],
        onNonEmpty: (all) =>
          Array.map(
            Array.groupWith(
              Array.sort(all, inOrder),
              (left, right) =>
                left.accountId === right.accountId &&
                left.side === right.side &&
                left.part.amount.currency === right.part.amount.currency &&
                dimensionsOf(left) === dimensionsOf(right),
            ),
            lineOf,
          ),
      }),
  );
