/**
 * A query value as a string that orders, by code unit, as the value does:
 * by kind first, then within the kind. effect-ext's evaluator orders strings
 * but no decimals, nor values of different kinds.
 *
 * @internal
 */

import { flow } from "effect/Function";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Page from "./Page.js";

/** Added to an exponent so it is never negative: a decimal's scale is a safe integer. */
const EXPONENT_OFFSET = 10n ** 17n;

const complement = (digits: string): string =>
  digits.replace(/\d/g, (digit) => `${9 - Number(digit)}`);

/**
 * A decimal: its sign, then its exponent, then its significant digits; for a
 * negative one both are complemented, and end in a character above every
 * digit, so a greater magnitude orders first.
 */
const ofDecimal = (value: BigDecimal.BigDecimal): string => {
  const { value: unscaled, scale } = BigDecimal.normalize(value);
  if (unscaled === 0n) {
    return "1";
  }
  const digits = `${unscaled < 0n ? -unscaled : unscaled}`;
  const exponent = `${EXPONENT_OFFSET + BigInt(digits.length) - BigInt(scale)}`.padStart(18, "0");
  return unscaled < 0n ? `0${complement(exponent + digits)}~` : `2${exponent}${digits}`;
};

/** A number, through its exact decimal; the infinities at either end, `NaN` after them. */
const ofNumber = (value: number): string =>
  Option.match(BigDecimal.fromNumber(value), {
    onNone: () =>
      value === Number.NEGATIVE_INFINITY ? "" : value === Number.POSITIVE_INFINITY ? "3" : "4",
    onSome: ofDecimal,
  });

/** The sort key of a query value. */
export const of = (value: Page.Key): string =>
  Match.value(value).pipe(
    Match.when(Predicate.isString, (text) => `0${text}`),
    Match.when(Predicate.isNumber, (number) => `1${ofNumber(number)}`),
    Match.when(Predicate.isBoolean, (flag) => (flag ? "21" : "20")),
    Match.when(DateTime.isDateTime, (time) => `3${ofNumber(DateTime.toEpochMillis(time))}`),
    Match.orElse((decimal) => `4${ofDecimal(decimal)}`),
  );

/** The sort key of an expression's value, which `Query.lower` only ever makes a query value. */
export const ofUnknown = flow(
  Option.liftPredicate(Page.isKey),
  Option.match({ onNone: () => "", onSome: of }),
);
