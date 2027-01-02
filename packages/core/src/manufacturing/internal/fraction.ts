/** Exact fractions in their lowest terms, so that adding many keeps them short. */

import * as BigDecimal from "effect/BigDecimal";
import * as BigInt from "effect/BigInt";
import type * as Unit from "../../catalogue/Unit.js";

/** An exact fraction of zero or more. */
export interface Fraction {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

const lowest = (numerator: bigint, denominator: bigint): Fraction => {
  const shared = BigInt.gcd(numerator, denominator);
  return { numerator: numerator / shared, denominator: denominator / shared };
};

/** None of it. */
export const zero: Fraction = { numerator: 0n, denominator: 1n };

/** All of it. */
export const one: Fraction = { numerator: 1n, denominator: 1n };

/** One decimal over another, which is greater than zero. */
export const over = ({ numerator, denominator }: Unit.Ratio): Fraction => {
  const scale = Math.max(numerator.scale, denominator.scale, 0);
  return lowest(
    BigDecimal.scale(numerator, scale).value,
    BigDecimal.scale(denominator, scale).value,
  );
};

/** Both together. */
export const sum = (self: Fraction, that: Fraction): Fraction =>
  lowest(
    self.numerator * that.denominator + that.numerator * self.denominator,
    self.denominator * that.denominator,
  );

/** What is left of one without another that is no more than it. */
export const minus = (self: Fraction, that: Fraction): Fraction =>
  lowest(
    self.numerator * that.denominator - that.numerator * self.denominator,
    self.denominator * that.denominator,
  );

/** So many times as much. */
export const times = (self: Fraction, that: Fraction): Fraction =>
  lowest(self.numerator * that.numerator, self.denominator * that.denominator);

/** Whether it is no more than another. */
export const isWithin = (self: Fraction, that: Fraction): boolean =>
  self.numerator * that.denominator <= that.numerator * self.denominator;

/** Whether there is nothing of it. */
export const isZero = ({ numerator }: Fraction): boolean => numerator === 0n;

/** As decimals, to divide and round. */
export const toRatio = ({ numerator, denominator }: Fraction): Unit.Ratio => ({
  numerator: BigDecimal.fromBigInt(numerator),
  denominator: BigDecimal.fromBigInt(denominator),
});
