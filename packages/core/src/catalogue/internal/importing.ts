/** What the importers of this module's records have in common. */

import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import type * as CalendarDate from "../../CalendarDate.js";
import * as Decimal from "../../Decimal.js";
import * as Importer from "../../imports/Importer.js";
import * as Attribute from "../Attribute.js";
import * as Barcode from "../Barcode.js";
import * as Unit from "../Unit.js";
import * as Validity from "../Validity.js";

/** Whether the file has a column for a field. */
export type Has<Cells> = (field: keyof Cells & string) => boolean;

/** A cell that holds a whole number from zero to `most`. */
export const countTo = (most: number): Schema.Codec<number, string> =>
  Schema.FiniteFromString.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: most }));

/** An amount of zero or more. */
export const Amount = Decimal.Decimal.check(Schema.isGreaterThanOrEqualToBigDecimal(Decimal.zero));

/** The two sides of an equals sign; the left is empty where there is none. */
const sidesOf = (cell: string) => {
  const at = cell.indexOf("=");
  return { left: cell.slice(0, Math.max(at, 0)).trim(), right: cell.slice(at + 1).trim() };
};

const PackCell = Schema.String.pipe(
  Schema.decodeTo(
    Unit.Pack,
    SchemaTransformation.transform({
      decode: (cell: string) => {
        const { left, right } = sidesOf(cell);
        return { unit: left, factor: right };
      },
      encode: ({ unit, factor }): string => `${unit}=${factor}`,
    }),
  ),
);

/** A product's own units, and how many of its base unit each is: `XBX=12; XPX=480`. */
export const Packs = Importer.several(PackCell);

const BarcodeCell = Schema.String.pipe(
  Schema.decodeTo(
    Barcode.Barcode,
    SchemaTransformation.transform({
      decode: (cell: string) => {
        const { left, right } = sidesOf(cell);
        return {
          kind: Barcode.isGtin(right) ? ("gtin" as const) : ("internal" as const),
          value: right,
          ...(left !== "" && { unit: left }),
        };
      },
      encode: ({ value, unit }): string => (unit === undefined ? value : `${unit}=${value}`),
    }),
  ),
);

/** The numbers on a variant, and on its packs under their units: `9312345678907; XBX=19312345678904`. */
export const Barcodes = Importer.several(BarcodeCell);

const ValueCell = Schema.String.pipe(
  Schema.decodeTo(
    Attribute.Value,
    SchemaTransformation.transform({
      decode: (cell: string) => {
        const { left, right } = sidesOf(cell);
        return { code: left === "" ? right : left, name: right };
      },
      encode: ({ code, name }): string => `${code}=${name}`,
    }),
  ),
);

/** An attribute's values, by their codes: `S=Small; M=Medium`. */
export const Values = Importer.several(ValueCell);

/** A change to a field that may be cleared: one for each that the file has a column for. */
export const over =
  <Row>(row: Row, has: Has<Row>) =>
  <K extends keyof Row & string>(
    field: K,
  ): Partial<Record<K, Option.Option<NonNullable<Row[K]>>>> =>
    has(field) ? Record.singleton(field, Option.fromNullishOr(row[field])) : {};

/** The days that a row says something holds, which it says in `validFrom` and `validUntil`. */
export const validityOf = ({
  validFrom,
  validUntil,
}: {
  readonly validFrom?: CalendarDate.CalendarDate;
  readonly validUntil?: CalendarDate.CalendarDate;
}): Validity.Validity =>
  Record.getSomes({
    from: Option.fromUndefinedOr(validFrom),
    until: Option.fromUndefinedOr(validUntil),
  });

/** What is wrong with those days. */
export const validityIssues = (row: Parameters<typeof validityOf>[0]) =>
  Schema.is(Validity.Validity)(validityOf(row))
    ? []
    : [{ path: ["validUntil"], issue: "The last day is before the first" }];
