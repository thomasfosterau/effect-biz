/**
 * Exchange rates: what one unit of a currency is worth in another on a day,
 * and who says so.
 *
 * {@link ExchangeRates} is the port a module asks. The rate it gives is a
 * record to keep with the amount converted, so that a document still says how
 * its figures came about after the rates have moved on.
 *
 * See {@link ExchangeRates} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as O from "effect/Order";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as BizError from "./BizError.js";
import * as CalendarDate from "./CalendarDate.js";
import * as Currency from "./Currency.js";
import * as Decimal from "./Decimal.js";
import * as Money from "./Money.js";
import * as Rate from "./Rate.js";
import * as Rounding from "./Rounding.js";
import type * as Tenancy from "./Tenancy.js";

/** What one unit of a currency was worth in another on a day. */
export class ExchangeRate extends Schema.Class<ExchangeRate, { readonly brand: unique symbol }>(
  "@effect-biz/ExchangeRate/ExchangeRate",
)({
  /** The currency converted from. */
  from: Currency.CurrencyCode,
  /** The currency converted to. */
  to: Currency.CurrencyCode,
  /** How many of `to` one of `from` is worth. */
  rate: Rate.Rate,
  /** The day it is of, which may be before the day asked about. */
  on: CalendarDate.CalendarDate,
  /** Who says so: `"RBA"`, `"manual"`. */
  source: Schema.NonEmptyString,
}) {}

/** Which rate is wanted. */
export interface Request {
  /** The currency converted from. */
  readonly from: Currency.CurrencyCode;
  /** The currency converted to. */
  readonly to: Currency.CurrencyCode;
  /** The day to convert on. */
  readonly on: CalendarDate.CalendarDate;
}

/**
 * The port that knows exchange rates. A pair it has no rate for on the day is
 * a `core.no-exchange-rate` violation.
 *
 * @example
 * ```ts
 * import { BigDecimal, Effect } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as Rate from "@thomasfosterau/effect-biz/Rate";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const usd = Currency.make("USD");
 * const aud = Currency.make("AUD");
 * const day = (text: string) => CalendarDate.CalendarDate.make(text);
 *
 * const layer = ExchangeRate.layer([
 *   new ExchangeRate.ExchangeRate({
 *     from: usd,
 *     to: aud,
 *     rate: new Rate.Rate({ value: Decimal.make("1.52") }),
 *     on: day("2026-06-30"),
 *     source: "manual",
 *   }),
 * ]);
 *
 * const program = Effect.gen(function* () {
 *   const rates = yield* ExchangeRate.ExchangeRates;
 *   const rate = yield* rates.rate({ from: usd, to: aud, on: day("2026-07-02") });
 *   const price = Money.make(Decimal.make("9.99"), usd);
 *   return yield* Effect.fromResult(ExchangeRate.convert(price, rate, Money.halfEven(aud)));
 * });
 *
 * const { amount, currency } = Effect.runSync(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *   ),
 * );
 * console.log(BigDecimal.format(amount), currency); // "15.18" "AUD"
 * ```
 */
export class ExchangeRates extends Context.Service<
  ExchangeRates,
  {
    /** The rate for a pair of currencies on a day: the latest known by then. */
    readonly rate: (
      request: Request,
    ) => Effect.Effect<
      ExchangeRate,
      BizError.Unavailable | BizError.BusinessRuleViolation,
      Tenancy.TenantContext
    >;
  }
>()("@effect-biz/ExchangeRate/ExchangeRates") {}

/** The digits kept of a rate worked out from its opposite. */
const inverted = /* @__PURE__ */ new Rounding.RoundingPolicy({ mode: "half-even", scale: 12 });

/** The rate the other way, to 12 decimals; `None` for one so large that it rounds to nothing. */
export const invert = ({ from, to, rate, on, source }: ExchangeRate): Option.Option<ExchangeRate> =>
  Option.map(
    Result.getSuccess(Rate.invert(rate, inverted)),
    (inverse) => new ExchangeRate({ from: to, to: from, rate: inverse, on, source }),
  );

const byDay: O.Order<ExchangeRate> = O.mapInput(O.String, ({ on }) => on);

/**
 * The rate for a request among those known: the latest of the day or before
 * it, a pair's opposite {@link invert}ed when that is newer. A currency is
 * worth one of itself. It does not go through a third currency.
 */
export const resolve = (
  rates: ReadonlyArray<ExchangeRate>,
  { from, to, on }: Request,
): Option.Option<ExchangeRate> => {
  if (from === to) {
    return Option.some(
      new ExchangeRate({
        from,
        to,
        rate: new Rate.Rate({ value: Decimal.one }),
        on,
        source: "same",
      }),
    );
  }
  const known = Array.filter(rates, (each) => each.on <= on);
  const opposite = Array.filter(known, (each) => each.from === to && each.to === from);
  // The pair itself comes last, so that it wins over its opposite on one day.
  const candidates = [
    ...Array.getSomes(Array.map(opposite, invert)),
    ...Array.filter(known, (each) => each.from === from && each.to === to),
  ];
  return Array.last(Array.sort(candidates, byDay));
};

/** What {@link resolve} gives, or the `core.no-exchange-rate` that {@link ExchangeRates} refuses with. */
export const answer = (
  rates: ReadonlyArray<ExchangeRate>,
  request: Request,
): Result.Result<ExchangeRate, BizError.BusinessRuleViolation> =>
  Result.fromOption(
    resolve(rates, request),
    () =>
      new BizError.BusinessRuleViolation({
        code: "core.no-exchange-rate",
        reason: `There is no rate from ${request.from} to ${request.to} by ${request.on}`,
        details: Option.some({ from: request.from, to: request.to, on: request.on }),
      }),
  );

/** The port over the rates given, for tests and for a host that sets its own. */
export const layer = (rates: ReadonlyArray<ExchangeRate>): Layer.Layer<ExchangeRates> =>
  Layer.succeed(
    ExchangeRates,
    ExchangeRates.of({ rate: (request) => Effect.fromResult(answer(rates, request)) }),
  );

/**
 * An amount in the rate's other currency, rounded with a policy. An amount
 * that is not in the rate's `from` is a `core.currency-mismatch` violation.
 */
export const convert = (
  { amount, currency }: Money.Money,
  { from, to, rate }: ExchangeRate,
  policy: Rounding.RoundingPolicy,
): Result.Result<Money.Money, BizError.BusinessRuleViolation> =>
  currency === from
    ? Result.succeed(Money.make(Rate.apply(amount, rate, policy), to))
    : Result.fail(
        new BizError.BusinessRuleViolation({
          code: "core.currency-mismatch",
          reason: `The rate is from ${from}, and the amount is in ${currency}`,
          details: Option.some({ left: currency, right: from }),
        }),
      );
