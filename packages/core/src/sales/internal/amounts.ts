/** Exact arithmetic on the lines of a document. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Currency from "../../Currency.js";
import * as Decimal from "../../Decimal.js";
import * as ExchangeRate from "../../ExchangeRate.js";
import * as Money from "../../Money.js";
import * as Rounding from "../../Rounding.js";
import * as Line from "../Line.js";

const { subtract } = BigDecimal;

/** The larger of an amount and zero. */
export const atLeastZero = (amount: BigDecimal.BigDecimal) => BigDecimal.max(amount, Decimal.zero);

/** How a company rounds an amount of a currency. */
export const policyFor = (
  mode: Rounding.RoundingMode,
  currency: Currency.CurrencyCode,
): Rounding.RoundingPolicy =>
  new Rounding.RoundingPolicy({ mode, scale: Currency.minorUnits(currency) });

/** `part / whole` of an amount, rounded; nothing of a whole of zero. */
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

/** One amount less another of the same currency. */
export const less = (left: Money.Money, right: Money.Money): Money.Money =>
  Money.make(subtract(left.amount, right.amount), left.currency);

type Priced = Pick<
  Line.Line,
  "unitPrice" | "gross" | "discounts" | "orderDiscount" | "total" | "tax" | "listTotal"
>;

/**
 * A line's amounts for another quantity at the price agreed on: its discounts
 * are in proportion, and never more than is left.
 */
export const rescaled = (
  line: Priced,
  from: BigDecimal.BigDecimal,
  to: BigDecimal.BigDecimal,
  mode: Rounding.RoundingMode,
): Priced => {
  if (BigDecimal.equals(from, to)) return line;
  const { currency } = line.unitPrice;
  const gross = Money.round(Money.multiply(line.unitPrice, to), policyFor(mode, currency));
  const within = (wanted: Money.Money, left: Money.Money) =>
    Money.make(BigDecimal.min(wanted.amount, left.amount), currency);
  const [left, discounts] = Array.mapAccum(line.discounts, gross, (rest, discount) => {
    const amount = within(shareOf(discount.amount, to, from, mode), rest);
    return [less(rest, amount), { ...discount, amount }];
  });
  const orderDiscount = within(shareOf(line.orderDiscount, to, from, mode), left);
  return {
    unitPrice: line.unitPrice,
    gross,
    discounts,
    orderDiscount,
    total: less(left, orderDiscount),
    tax: Option.none(),
    listTotal: Option.map(line.listTotal, (listed) => shareOf(listed, to, from, mode)),
  };
};

/** What the lines of a document come to. */
export const totalsOf = (
  lines: ReadonlyArray<Pick<Line.Line, "total" | "orderDiscount" | "tax">>,
  {
    currency,
    isTaxInclusive,
    exchangeRate,
    mode,
  }: {
    readonly currency: Currency.CurrencyCode;
    readonly isTaxInclusive: boolean;
    readonly exchangeRate: ExchangeRate.ExchangeRate;
    readonly mode: Rounding.RoundingMode;
  },
): Line.Totals => {
  const total = totalOf(
    currency,
    Array.map(lines, (line) => line.total),
  );
  const discount = totalOf(
    currency,
    Array.map(lines, ({ orderDiscount }) => orderDiscount),
  );
  const payable = totalOf(
    currency,
    Array.map(lines, (line) => Line.payableOf(line, isTaxInclusive)),
  );
  const taxes = Array.getSomes(Array.map(lines, ({ tax }) => tax));
  return new Line.Totals({
    subtotal: Money.make(BigDecimal.sum(total.amount, discount.amount), currency),
    discount,
    total,
    tax: Array.isReadonlyArrayNonEmpty(taxes)
      ? Option.some(totalOf(currency, taxes))
      : Option.none(),
    payable,
    basePayable: inBase(payable, exchangeRate, mode),
    exchangeRate,
  });
};

/** An amount of a document in the company's base currency. */
export const inBase = (
  { amount }: Money.Money,
  { rate, to }: ExchangeRate.ExchangeRate,
  mode: Rounding.RoundingMode,
): Money.Money =>
  Money.round(Money.make(BigDecimal.multiply(amount, rate.value), to), policyFor(mode, to));
