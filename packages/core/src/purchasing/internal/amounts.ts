/** Exact arithmetic on the lines of a document. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Currency from "../../Currency.js";
import * as Decimal from "../../Decimal.js";
import * as Money from "../../Money.js";
import * as Percentage from "../../Percentage.js";
import type * as Quantity from "../../Quantity.js";
import * as Rounding from "../../Rounding.js";

/** The larger of an amount and zero. */
export const atLeastZero = (amount: BigDecimal.BigDecimal) => BigDecimal.max(amount, Decimal.zero);

/** How a price or a quantity worked out from another is kept. */
export const fine = (scale: number) => new Rounding.RoundingPolicy({ mode: "half-even", scale });

const policyFor = (mode: Rounding.RoundingMode, currency: Currency.CurrencyCode) =>
  new Rounding.RoundingPolicy({ mode, scale: Currency.minorUnits(currency) });

/** `part / whole` of an amount, rounded to the currency; nothing of a whole of zero. */
export const shareOf = (
  { amount, currency }: Money.Money,
  part: BigDecimal.BigDecimal,
  whole: BigDecimal.BigDecimal,
  mode: Rounding.RoundingMode,
): Money.Money =>
  Money.make(
    Option.getOrElse(
      Decimal.divide(BigDecimal.multiply(amount, part), whole, policyFor(mode, currency)),
      () => Decimal.zero,
    ),
    currency,
  );

/** The sum of amounts already known to be in one currency. */
export const totalOf = (
  currency: Currency.CurrencyCode,
  amounts: ReadonlyArray<Money.Money>,
): Money.Money =>
  Money.make(BigDecimal.sumAll(Array.map(amounts, ({ amount }) => amount)), currency);

/** What makes up the price of a line. */
interface Priced {
  readonly quantity: Quantity.Quantity;
  readonly unitPrice: Money.Money;
  readonly discount: Option.Option<Percentage.Percentage>;
  readonly freight: Option.Option<Money.Money>;
}

/** What one costs once the discount is off, exactly. */
export const netPriceOf = ({
  unitPrice,
  discount,
}: Pick<Priced, "unitPrice" | "discount">): Money.Money =>
  Option.match(discount, {
    onNone: () => unitPrice,
    onSome: (off) =>
      Money.multiply(unitPrice, BigDecimal.subtract(Decimal.one, Percentage.toFactor(off))),
  });

/** What a line comes to: its quantity at the net price, and its freight. */
export const lineTotal = (line: Priced, mode: Rounding.RoundingMode): Money.Money => {
  const { currency } = line.unitPrice;
  return totalOf(currency, [
    Money.round(Money.multiply(netPriceOf(line), line.quantity.amount), policyFor(mode, currency)),
    ...Option.toArray(line.freight),
  ]);
};
