/**
 * What a document and its tax come to in the company's own currency, for
 * whatever issues one and posts it: invoices, credit notes and bills.
 *
 * See {@link convert} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as BizError from "../BizError.js";
import * as Currency from "../Currency.js";
import * as Decimal from "../Decimal.js";
import * as ExchangeRate from "../ExchangeRate.js";
import * as Money from "../Money.js";
import * as Rounding from "../Rounding.js";
import type * as Calculation from "./Calculation.js";
import * as TaxCode from "./TaxCode.js";

/** What a document comes to in the company's own currency. */
export class Conversion extends Schema.Class<Conversion, { readonly brand: unique symbol }>(
  "@effect-biz/tax/Conversion/Conversion",
)({
  /** The rate it was converted at; one to one in the company's own currency. */
  rate: ExchangeRate.ExchangeRate,
  /** What each line comes to before tax, in the calculation's order. They add up to `net`. */
  lines: Schema.Array(Schema.Struct({ id: Schema.NonEmptyString, net: Money.Money })),
  /** The tax of each code. They add up to `tax`. */
  codes: Schema.Array(Schema.Struct({ taxCodeId: TaxCode.TaxCodeId, tax: Money.Money })),
  /** What it comes to before tax. */
  net: Money.Money,
  /** The tax on it. */
  tax: Money.Money,
  /** What it comes to with the tax: exactly `net` and `tax`. */
  gross: Money.Money,
}) {}

/** Splits what rounding left over between lines by their size, or evenly when they come to nothing. */
const share = (
  left: Money.Money,
  nets: ReadonlyArray<Money.Money>,
  policy: Rounding.RoundingPolicy,
): Result.Result<ReadonlyArray<Money.Money>, BizError.BusinessRuleViolation> => {
  const sizes = Array.map(nets, ({ amount }) => BigDecimal.abs(amount));
  const weights = Array.every(sizes, BigDecimal.isZero)
    ? Array.map(sizes, () => Decimal.one)
    : sizes;
  return Array.isReadonlyArrayNonEmpty(weights)
    ? Money.allocate(left, weights, policy)
    : Result.succeed([]);
};

/**
 * A document's amounts in the rate's other currency, in whole minor units.
 *
 * What is owed and each code's tax are converted and rounded, and the net is
 * what is left, so that a journal of them balances. Each line is converted
 * too, and the cents by which the lines then miss the net are shared between
 * them by size. A rate from another currency than the document's is a
 * `core.currency-mismatch` violation.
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
 * import * as TaxCode from "@thomasfosterau/effect-biz/tax/TaxCode";
 *
 * const usd = Currency.make("USD");
 * const id = TaxCode.TaxCodeId.make("0190a6e4-1c2d-7abc-8def-000000000001");
 * const rate = new ExchangeRate.ExchangeRate({
 *   from: usd,
 *   to: Currency.make("AUD"),
 *   rate: new Rate.Rate({ value: Decimal.make("1.5") }),
 *   on: CalendarDate.CalendarDate.make("2026-06-30"),
 *   source: "manual",
 * });
 *
 * const { net, tax, gross } = Result.getOrThrow(
 *   Result.gen(function* () {
 *     const calculation = yield* Calculation.calculate(
 *       [
 *         {
 *           id: "1",
 *           amount: Money.make(Decimal.make("0.30"), usd),
 *           code: { id, code: "GST", kind: "taxable" },
 *           percentage: new Percentage.Percentage({ value: Decimal.make("10") }),
 *         },
 *       ],
 *       { currency: usd, isTaxInclusive: false, basis: "document", mode: "half-from-zero" },
 *     );
 *     return yield* Conversion.convert(calculation, rate, "half-from-zero");
 *   }),
 * );
 *
 * // 0.30 is 0.45 by itself: what is owed and the tax are rounded, and the net is what is left.
 * console.log([net, tax, gross].map(({ amount }) => BigDecimal.format(amount)).join(" ")); // "0.45 0.05 0.5"
 * ```
 */
export const convert = (
  { lines, codes, gross }: Calculation.Calculation,
  rate: ExchangeRate.ExchangeRate,
  mode: Rounding.RoundingMode,
): Result.Result<Conversion, BizError.BusinessRuleViolation> =>
  Result.gen(function* () {
    const policy = new Rounding.RoundingPolicy({ mode, scale: Currency.minorUnits(rate.to) });
    const owed = yield* ExchangeRate.convert(gross, rate, policy);
    const taxes = yield* Result.all(
      Array.map(codes, ({ taxCodeId, tax }) =>
        Result.map(ExchangeRate.convert(tax, rate, policy), (amount) => ({
          taxCodeId,
          tax: amount,
        })),
      ),
    );
    const tax = yield* Money.sum(
      rate.to,
      Array.map(taxes, (each) => each.tax),
    );
    const net = yield* Money.subtract(owed, tax);
    const nets = yield* Result.all(
      Array.map(lines, (line) => ExchangeRate.convert(line.net, rate, policy)),
    );
    const left = yield* Money.subtract(net, yield* Money.sum(rate.to, nets));
    const shares = yield* share(
      left,
      Array.map(lines, (line) => line.net),
      policy,
    );
    const own = yield* Result.all(Array.zipWith(nets, shares, Money.add));

    return new Conversion({
      rate,
      lines: Array.zipWith(lines, own, ({ id }, amount) => ({ id, net: amount })),
      codes: taxes,
      net,
      tax,
      gross: owed,
    });
  });
