/**
 * Currency codes and the one ISO 4217 minor-unit table.
 *
 * A {@link CurrencyCode} is three upper-case letters, branded. {@link minorUnits}
 * is the number of fraction digits the currency's smallest unit has (2 for the
 * dollar, 0 for the yen, 3 for the dinar); every module that converts between
 * major and minor units reads it from here.
 *
 * See {@link minorUnits} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";

/** The shape of an ISO 4217 alphabetic code: three upper-case letters. */
export const CurrencyCode = Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/)).pipe(
  Schema.brand("CurrencyCode"),
);

/** An ISO 4217 alphabetic currency code, such as `"AUD"`. */
export type CurrencyCode = typeof CurrencyCode.Type;

/**
 * Parses a currency code and throws when it is not three upper-case letters:
 * for literals in code and tests, never for input (decode that with
 * {@link CurrencyCode}).
 */
export const make = (text: string): CurrencyCode => Schema.decodeSync(CurrencyCode)(text);

/** Minor-unit digits by currency code. */
interface Exponents {
  readonly [code: string]: 0 | 3 | 4;
}

/** The currencies whose ISO 4217 exponent is not 2. */
const EXPONENTS: Exponents = {
  BIF: 0,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  ISK: 0,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  PYG: 0,
  RWF: 0,
  UGX: 0,
  UYI: 0,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XOF: 0,
  XPF: 0,
  BHD: 3,
  IQD: 3,
  JOD: 3,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  TND: 3,
  CLF: 4,
  UYW: 4,
};

/**
 * The number of minor-unit digits of a currency (its ISO 4217 exponent): 0 for
 * `JPY`, 3 for `KWD`, 4 for `CLF`, and 2 for every other code.
 *
 * @example
 * ```ts
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 *
 * console.log(Currency.minorUnits(Currency.make("AUD"))); // 2
 * console.log(Currency.minorUnits(Currency.make("JPY"))); // 0
 * console.log(Currency.minorUnits(Currency.make("KWD"))); // 3
 * ```
 */
export const minorUnits = (code: CurrencyCode): 0 | 2 | 3 | 4 => EXPONENTS[code] ?? 2;
