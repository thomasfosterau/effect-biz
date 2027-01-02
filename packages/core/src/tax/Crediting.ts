/**
 * What crediting some of a document takes off its tax, and off what it comes
 * to in the company's own currency.
 *
 * The tax is the document's own: nothing is taxed again at the rates of
 * another day, and nothing is converted at another rate. What is credited so
 * far takes its share of each amount, rounded, and a credit is what that adds.
 * So credits never come to more than the document, and come to exactly the
 * same once all of it is credited.
 *
 * See {@link credit} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import * as BizError from "../BizError.js";
import * as Currency from "../Currency.js";
import * as Decimal from "../Decimal.js";
import * as Money from "../Money.js";
import * as Rounding from "../Rounding.js";
import * as Calculation from "./Calculation.js";
import * as Conversion from "./Conversion.js";
import { share } from "./internal/sharing.js";

/** The amounts of a document, or of a credit of it. */
export interface Amounts {
  /** The tax on it. */
  readonly tax: Calculation.Calculation;
  /** What it comes to in the company's own currency. */
  readonly base: Conversion.Conversion;
}

/** A document that may be credited, whose lines are all of zero or more. */
export interface Document extends Amounts {
  /** Whether its lines' amounts include the tax. */
  readonly isTaxInclusive: boolean;
}

/** How much of a document's line to credit. */
export interface Line {
  /** The document's line. */
  readonly id: string;
  /** How much of it, with the tax or without, as the document's own amounts are. */
  readonly amount: Money.Money;
}

const zeroOrMore = O.max(BigDecimal.Order);

const sumOf = (amounts: ReadonlyArray<Money.Money>) =>
  BigDecimal.sumAll(Array.map(amounts, ({ amount }) => amount));

/** The share of an amount that a part of a whole has. All of it has all, also when it comes to nothing. */
const shareOf = (
  { amount }: Money.Money,
  part: BigDecimal.BigDecimal,
  whole: BigDecimal.BigDecimal,
  policy: Rounding.RoundingPolicy,
) =>
  Option.getOrElse(Decimal.divide(BigDecimal.multiply(amount, part), whole, policy), () => amount);

const policyFor = (mode: Rounding.RoundingMode, currency: Currency.CurrencyCode) =>
  new Rounding.RoundingPolicy({ mode, scale: Currency.minorUnits(currency) });

/** The amount of a taxed line that is credited: with the tax, or without. */
const priceOf = (
  { net, gross }: Pick<Calculation.TaxedLine, "net" | "gross">,
  isTaxInclusive: boolean,
) => (isTaxInclusive ? gross : net);

/** What is left of a document's line, after some credits of it: nothing of one it does not have. */
export const leftOf = (
  { tax, isTaxInclusive }: Document,
  earlier: ReadonlyArray<Amounts>,
  id: string,
): Money.Money => {
  const pricesIn = (calculation: Calculation.Calculation) =>
    Array.map(
      Array.filter(calculation.lines, (line) => line.id === id),
      (line) => priceOf(line, isTaxInclusive),
    );
  return Money.make(
    BigDecimal.subtract(
      sumOf(pricesIn(tax)),
      sumOf(Array.flatMap(earlier, (credited) => pricesIn(credited.tax))),
    ),
    tax.gross.currency,
  );
};

/** The tax that is credited with an amount of a line. */
const taxedLine = (
  document: Document,
  earlier: ReadonlyArray<Amounts>,
  { id, amount: { amount, currency } }: Line,
  mode: Rounding.RoundingMode,
): Result.Result<Calculation.TaxedLine, BizError.BusinessRuleViolation> => {
  const { tax, isTaxInclusive } = document;
  const left = leftOf(document, earlier, id);
  const isWithin =
    !BigDecimal.isNegative(amount) &&
    currency === left.currency &&
    BigDecimal.isLessThanOrEqualTo(amount, left.amount);
  return Result.map(
    Result.fromOption(
      Option.filter(
        Array.findFirst(tax.lines, (line) => line.id === id),
        () => isWithin,
      ),
      () =>
        new BizError.BusinessRuleViolation({
          code: "tax.over-credited",
          reason: "More of a line is credited than is left of it",
          details: Option.some({
            lineId: id,
            amount: BigDecimal.format(amount),
            left: BigDecimal.format(left.amount),
          }),
        }),
    ),
    (line) => {
      const whole = priceOf(line, isTaxInclusive).amount;
      const before = sumOf(
        Array.flatMap(earlier, (credited) =>
          Array.flatMap(credited.tax.lines, (each) => (each.id === id ? [each.tax] : [])),
        ),
      );
      // Everything of the line that is credited once this is, and its share of the tax.
      const credited = BigDecimal.sum(BigDecimal.subtract(whole, left.amount), amount);
      const portion = shareOf(line.tax, credited, whole, policyFor(mode, currency));
      const added = zeroOrMore(BigDecimal.subtract(portion, before), Decimal.zero);
      const own = isTaxInclusive ? O.min(BigDecimal.Order)(added, amount) : added;

      return { ...line, ...Calculation.split(amount, own, { currency, isTaxInclusive }) };
    },
  );
};

/** An amount in the document's currency, and what it is in the company's own. */
interface Both {
  readonly own: Money.Money;
  readonly base: Money.Money;
}

/** The tax of a code, in both currencies. */
const codesIn =
  (taxCodeId: string) =>
  ({ tax, base }: Amounts): ReadonlyArray<Both> =>
    Array.flatMap(Array.zip(tax.codes, base.codes), ([own, each]) =>
      own.taxCodeId === taxCodeId ? [{ own: own.tax, base: each.tax }] : [],
    );

/** What a line comes to before tax, in both currencies. */
const netsIn =
  (id: string) =>
  ({ tax, base }: Amounts): ReadonlyArray<Both> =>
    Array.flatMap(Array.zip(tax.lines, base.lines), ([own, each]) =>
      own.id === id ? [{ own: own.net, base: each.net }] : [],
    );

const grossIn = ({ tax, base }: Amounts): ReadonlyArray<Both> => [
  { own: tax.gross, base: base.gross },
];

/** What a credit comes to in the company's own currency. */
const convert = (
  document: Document,
  earlier: ReadonlyArray<Amounts>,
  credited: Calculation.Calculation,
  mode: Rounding.RoundingMode,
): Result.Result<Conversion.Conversion, BizError.BusinessRuleViolation> =>
  Result.gen(function* () {
    const { rate } = document.base;
    const policy = policyFor(mode, rate.to);
    const money = (amount: BigDecimal.BigDecimal) => Money.make(amount, rate.to);
    /** What a credit adds to the share of a figure that the earlier ones took. */
    const added = (read: (amounts: Amounts) => ReadonlyArray<Both>, now: Money.Money) => {
      const before = Array.flatMap(earlier, read);
      const all = BigDecimal.sum(now.amount, sumOf(Array.map(before, ({ own }) => own)));
      return BigDecimal.subtract(
        BigDecimal.sumAll(
          Array.map(read(document), ({ own, base }) => shareOf(base, all, own.amount, policy)),
        ),
        sumOf(Array.map(before, ({ base }) => base)),
      );
    };
    const owed = money(zeroOrMore(added(grossIn, credited.gross), Decimal.zero));
    const codes = Array.map(credited.codes, ({ taxCodeId, tax }) => ({
      taxCodeId,
      tax: money(zeroOrMore(added(codesIn(taxCodeId), tax), Decimal.zero)),
    }));
    const taxes = money(sumOf(Array.map(codes, ({ tax }) => tax)));
    const net = yield* Money.subtract(owed, taxes);
    const nets = Array.map(credited.lines, (line) => added(netsIn(line.id), line.net));
    const shares = yield* share(
      money(BigDecimal.subtract(net.amount, BigDecimal.sumAll(nets))),
      Array.map(credited.lines, (line) => line.net),
      policy,
    );

    return new Conversion.Conversion({
      rate,
      lines: Array.map(
        Array.zip(Array.zip(credited.lines, nets), shares),
        ([[{ id }, own], rest]) => ({ id, net: money(BigDecimal.sum(own, rest.amount)) }),
      ),
      codes,
      net,
      tax: taxes,
      gross: owed,
    });
  });

/**
 * What crediting some of a document's lines comes to, given what was credited
 * of it before. Each line is given once, and its amount is in whole minor
 * units.
 *
 * More than is left of a line is a `tax.over-credited` violation.
 *
 * @example
 * ```ts
 * import { BigDecimal, Result } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
 * import * as Rate from "@thomasfosterau/effect-biz/Rate";
 * import * as Calculation from "@thomasfosterau/effect-biz/tax/Calculation";
 * import * as Conversion from "@thomasfosterau/effect-biz/tax/Conversion";
 * import * as Crediting from "@thomasfosterau/effect-biz/tax/Crediting";
 * import * as TaxCode from "@thomasfosterau/effect-biz/tax/TaxCode";
 *
 * const aud = Currency.make("AUD");
 * const mode = "half-from-zero";
 * const code = {
 *   id: TaxCode.TaxCodeId.make("0190a6e4-1c2d-7abc-8def-000000000001"),
 *   code: "GST",
 *   kind: "taxable",
 * } as const;
 * const rate = new ExchangeRate.ExchangeRate({
 *   from: aud,
 *   to: aud,
 *   rate: new Rate.Rate({ value: Decimal.make("1") }),
 *   on: CalendarDate.CalendarDate.make("2026-06-30"),
 *   source: "manual",
 * });
 * const third = Money.make(Decimal.make("0.05"), aud);
 *
 * const taxes = Result.gen(function* () {
 *   const percentage = new Percentage.Percentage({ value: Decimal.make("10") });
 *   const amount = Money.make(Decimal.make("0.15"), aud);
 *   const tax = yield* Calculation.calculate([{ id: "1", amount, code, percentage }], {
 *     currency: aud,
 *     isTaxInclusive: false,
 *     basis: "line",
 *     mode,
 *   });
 *   const base = yield* Conversion.convert(tax, rate, mode);
 *   const document = { tax, base, isTaxInclusive: false };
 *   const first = yield* Crediting.credit(document, [], [{ id: "1", amount: third }], mode);
 *   const second = yield* Crediting.credit(document, [first], [{ id: "1", amount: third }], mode);
 *   return [tax, first.tax, second.tax].map((each) => BigDecimal.format(each.tax.amount));
 * });
 *
 * // The tax of two cents is credited a cent at a time, and then there is none left.
 * console.log(Result.getOrThrow(taxes).join(" ")); // "0.02 0.01 0"
 * ```
 */
export const credit = (
  document: Document,
  earlier: ReadonlyArray<Amounts>,
  lines: ReadonlyArray<Line>,
  mode: Rounding.RoundingMode,
): Result.Result<Amounts, BizError.BusinessRuleViolation> =>
  Result.gen(function* () {
    const taxed = yield* Result.all(
      Array.map(lines, (line) => taxedLine(document, earlier, line, mode)),
    );
    const tax = Calculation.fromLines(document.tax.gross.currency, taxed);
    const base = yield* convert(document, earlier, tax, mode);

    return { tax, base };
  });
