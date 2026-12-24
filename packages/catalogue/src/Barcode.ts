/**
 * Barcodes: the numbers of GS1's retail and trade symbols, with their check
 * digits, and codes of a business's own.
 *
 * See {@link isGtin} for an example.
 *
 * @module
 */

import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Arr from "effect/Array";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

/**
 * What a barcode is: a Global Trade Item Number, which includes every EAN-8,
 * UPC-A, EAN-13 and ITF-14, or a code of the business's own.
 */
export const Kind = Schema.Literals(["gtin", "internal"]);

/** What a barcode is. */
export type Kind = typeof Kind.Type;

/**
 * Whether text is a GTIN: 8, 12, 13 or 14 digits, the last of which checks
 * the others by GS1's modulo 10.
 *
 * @example
 * ```ts
 * import * as Barcode from "@thomasfosterau/effect-biz-catalogue/Barcode";
 *
 * console.log(Barcode.isGtin("4006381333931")); // true
 * console.log(Barcode.isGtin("4006381333932")); // false
 * ```
 */
export const isGtin = (text: string): boolean =>
  /^(?:\d{8}|\d{12,14})$/.test(text) &&
  // From the right, the check digit weighs 1 and the digits before it 3 and 1 by turns.
  Arr.reduce(
    Arr.reverse(Str.split(text, "")),
    0,
    (sum, digit, index) => sum + Number(digit) * (index % 2 === 0 ? 1 : 3),
  ) %
    10 ===
    0;

/** A number that is on a variant, or on a pack of it. */
export const Barcode = Schema.Struct({
  /** What it is. */
  kind: Kind,
  /** The number, or text, that a scanner reads. */
  value: Schema.Trimmed.check(Schema.isNonEmpty()),
  /** The unit it is on, when that is not the product's base unit: the box's own. */
  unit: Schema.optionalKey(Quantity.UnitCode),
}).check(
  Schema.makeFilter(({ kind, value }) => kind !== "gtin" || isGtin(value), {
    identifier: "Barcode",
    title: "Barcode",
    description: "A GTIN of 8, 12, 13 or 14 digits with a valid check digit",
    expected: "a GTIN of 8, 12, 13 or 14 digits with a valid check digit",
  }),
);

/** A number that is on a variant, or on a pack of it. */
export type Barcode = typeof Barcode.Type;

/**
 * What two barcodes are compared by: a GTIN's 14 digits, so that a UPC-A and
 * the EAN-13 that a scanner reads it as are one.
 */
export const keyOf = (value: string): string => (isGtin(value) ? value.padStart(14, "0") : value);
