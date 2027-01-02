/**
 * Australia's business and tax identifiers: ABN, ACN, ARBN and tax file
 * number, each checked by its length and its check digits. They say that a
 * number is well formed, not that anybody was given it: `./AbnLookup` asks the
 * register.
 *
 * See {@link schemes} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Schema from "effect/Schema";
import * as Identifier from "../Identifier.js";

/** The sum of each digit times the weight at its place. */
const weighted = (digits: string, weights: ReadonlyArray<number>): number =>
  Array.reduce(weights, 0, (sum, weight, index) => sum + weight * Number(digits.charAt(index)));

const ABN_WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];

/** A whole number once 1 is taken from its first digit, which adds 10 to the sum. */
const isAbn = (value: string): boolean =>
  /^[1-9]\d{10}$/.test(value) && weighted(value, ABN_WEIGHTS) % 89 === 10;

/** The last digit is what brings the weighted sum of all nine to a multiple of ten. */
const isCompanyNumber = (value: string): boolean =>
  /^(?!0{9})\d{9}$/.test(value) && weighted(value, [8, 7, 6, 5, 4, 3, 2, 1, 1]) % 10 === 0;

const isTaxFileNumber = (value: string): boolean =>
  /^(?!0{9})\d{9}$/.test(value) && weighted(value, [1, 4, 3, 7, 5, 8, 6, 9, 10]) % 11 === 0;

/** An Australian Business Number: 11 digits, without spaces. */
export const Abn = Schema.String.check(
  Schema.makeFilter(isAbn, {
    identifier: "Abn",
    title: "ABN",
    description: "An Australian Business Number, as its 11 digits",
    expected: "an ABN",
  }),
).pipe(Schema.brand("Abn"));

/** An Australian Business Number: 11 digits, without spaces. */
export type Abn = typeof Abn.Type;

/**
 * What ASIC registers a body under: an ACN for a company, or an ARBN for one
 * formed elsewhere. Nine digits, without spaces; the two are checked alike,
 * and nothing in the number tells them apart.
 */
export const AsicNumber = Schema.String.check(
  Schema.makeFilter(isCompanyNumber, {
    identifier: "AsicNumber",
    title: "ACN or ARBN",
    description: "An Australian Company Number or Registered Body Number, as its nine digits",
    expected: "an ACN or ARBN",
  }),
).pipe(Schema.brand("AsicNumber"));

/** What ASIC registers a body under: an ACN or an ARBN. */
export type AsicNumber = typeof AsicNumber.Type;

const scheme = (name: string, validate: (value: string) => boolean): Identifier.Scheme => ({
  scheme: name,
  normalise: (value) => value.replaceAll(/[\s-]/g, ""),
  validate,
});

/**
 * The identifier schemes: `AU.ABN`, `AU.ACN`, `AU.ARBN` and `AU.TFN`. Each is
 * stored as its digits alone.
 *
 * A tax file number has nine digits, as every individual's does; the eight
 * digits that some organisations hold are refused, and so are the codes that
 * stand for no number in a report to the tax office (`000 000 000`, `111 111 111`).
 * The law limits who may keep one: give it only to what stores it as a secret.
 *
 * @example
 * ```ts
 * import { Result } from "effect";
 * import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
 * import * as Identifiers from "@thomasfosterau/effect-biz/au/Identifiers";
 *
 * const { parse } = Identifier.makeSchemes(Identifiers.schemes);
 * const abn = new Identifier.Identifier({ scheme: "AU.ABN", value: "51 824 753 556" });
 * const wrong = new Identifier.Identifier({ scheme: "AU.ABN", value: "51 824 753 557" });
 *
 * console.log(Result.getOrThrow(parse(abn)).value); // "51824753556"
 * console.log(Result.isFailure(parse(wrong))); // true
 * ```
 */
export const schemes: ReadonlyArray<Identifier.Scheme> = [
  scheme("AU.ABN", isAbn),
  scheme("AU.ACN", isCompanyNumber),
  scheme("AU.ARBN", isCompanyNumber),
  scheme("AU.TFN", isTaxFileNumber),
];

/**
 * A stored number as it is written for people, in groups of three from the
 * right: an ABN as `"51 824 753 556"`, any of the others as `"004 085 616"`.
 *
 * @example
 * ```ts
 * import * as Identifiers from "@thomasfosterau/effect-biz/au/Identifiers";
 *
 * console.log(Identifiers.format("51824753556")); // "51 824 753 556"
 * ```
 */
export const format = (digits: string): string => digits.replaceAll(/\B(?=(?:\d{3})+$)/g, " ");
