/**
 * A vendor-neutral monetary amount, and the conversions between it and the
 * exact `Money` of `./Money` ({@link fromMoney}, {@link toMoney}).
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { BusinessRuleViolation } from "../BizError.js";
import { CurrencyCode, minorUnits as isoMinorUnits } from "../Currency.js";
import * as Exact from "../Money.js";

/**
 * A lower-case ISO 4217 currency code, such as `"usd"`: the form payment
 * providers take, and the type of every currency a caller passes. Make a
 * literal with `Currency.make("usd")`. The `currency` a provider returns stays
 * a plain string.
 */
export const Currency = Schema.String.check(
  Schema.isPattern(/^[a-z]{3}$/, { message: "a payments currency is three lower-case letters" }),
).pipe(Schema.brand("PaymentsCurrency"));

/** A lower-case ISO 4217 currency code; see {@link Currency}. */
export type Currency = typeof Currency.Type;

/**
 * Represents an amount of money in the smallest currency unit (e.g. cents for
 * USD), paired with an ISO 4217 currency code.
 *
 * Using the smallest currency unit avoids floating-point rounding issues and
 * matches the representation used by most payment providers.
 */
export class Money extends Schema.Class<Money, { readonly brand: unique symbol }>(
  "@effect-biz/payments/Money",
)({
  /** The amount in the smallest currency unit (e.g. `2000` = $20.00). */
  amount: Schema.Int,
  /** The lower-cased ISO 4217 currency code, e.g. `"usd"`. */
  currency: Currency,
}) {}

/**
 * Construct a {@link Money} value from a minor-unit amount and currency.
 */
export const make = (amount: number, currency: Currency): Money => Money.make({ amount, currency });

/**
 * How many fraction digits a provider's minor-unit amounts have, per currency.
 * Providers depart from ISO 4217 for some currencies (Stripe takes `ISK` with
 * two digits, where ISO has none), so use the provider's own function
 * (`StripePayments.minorUnits`); `Currency.minorUnits` is the ISO table.
 */
export type MinorUnits = (currency: CurrencyCode) => number;

/** The violation for a number of minor units a `number` cannot hold exactly. */
const moneyRange = (currency: string): BusinessRuleViolation =>
  new BusinessRuleViolation({
    code: "core.money-range",
    reason: "The amount is not a safe integer number of minor units",
    details: Option.some({ currency }),
  });

/**
 * The payments amount of an exact amount, in the provider's minor units. It
 * never rounds: an amount finer than the currency's or the provider's minor
 * unit fails with `core.money-scale` (round it first), and one outside the
 * safe-integer range with `core.money-range`.
 *
 * @example
 * ```ts
 * import { Result } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import { Money as PaymentsMoney } from "@thomasfosterau/effect-biz/Payments";
 *
 * const total = Money.make(Decimal.make("12.5"), Currency.make("AUD"));
 *
 * // With a provider, pass its own table (`StripePayments.minorUnits`).
 * const charge = Result.getOrThrow(PaymentsMoney.fromMoney(total, Currency.minorUnits));
 * console.log(charge.amount, charge.currency); // 1250 "aud"
 *
 * const back = Result.getOrThrow(PaymentsMoney.toMoney(charge, Currency.minorUnits));
 * console.log(Money.Equivalence(back, total)); // true
 * ```
 */
export const fromMoney = (
  money: Exact.Money,
  minorUnits: MinorUnits,
): Result.Result<Money, BusinessRuleViolation> => {
  const digits = minorUnits(money.currency);
  const allowed = Math.min(digits, isoMinorUnits(money.currency));
  if (BigDecimal.normalize(money.amount).scale > allowed) {
    return Result.fail(
      new BusinessRuleViolation({
        code: "core.money-scale",
        reason: `A ${money.currency} payment has at most ${allowed} fraction digits`,
        details: Option.some({
          amount: BigDecimal.format(money.amount),
          currency: money.currency,
        }),
      }),
    );
  }
  const amount = Number(BigDecimal.scale(money.amount, digits).value);
  return Number.isSafeInteger(amount)
    ? Result.succeed(make(amount, Currency.make(money.currency.toLowerCase())))
    : Result.fail(moneyRange(money.currency));
};

/**
 * The exact amount of a payments amount in the provider's minor units: a
 * {@link Money}, or any entity with an `amount` and a `currency` (a
 * `PaymentIntent`, a `Refund`). Fails with `core.invalid-currency` when the
 * provider's currency is not a three-letter code, and with `core.money-range`
 * when the amount is not a safe integer. See {@link fromMoney} for an example.
 */
export const toMoney = (
  payment: { readonly amount: number; readonly currency: string },
  minorUnits: MinorUnits,
): Result.Result<Exact.Money, BusinessRuleViolation> =>
  Option.match(Schema.decodeOption(CurrencyCode)(payment.currency.toUpperCase()), {
    onNone: () =>
      Result.fail(
        new BusinessRuleViolation({
          code: "core.invalid-currency",
          reason: "The currency is not a three-letter ISO 4217 code",
          details: Option.some({ currency: payment.currency }),
        }),
      ),
    onSome: (currency) =>
      Number.isSafeInteger(payment.amount)
        ? Result.succeed(
            Exact.make(BigDecimal.make(BigInt(payment.amount), minorUnits(currency)), currency),
          )
        : Result.fail(moneyRange(currency)),
  });

/** Shared shape for metadata bags accepted/returned across resources. */
export const Metadata = Schema.Record(Schema.String, Schema.String);

/** A bag of arbitrary string key/value pairs attached to a resource. */
export type Metadata = typeof Metadata.Type;
