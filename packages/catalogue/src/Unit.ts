/**
 * Units of measure, and exact conversion between them.
 *
 * Every tenant has the {@link standard} units, by their UN/CEFACT
 * Recommendation 20 codes; a {@link Unit} is one it adds (a pallet, a bolt of
 * cloth). A unit belongs to a {@link Category} and is worth an exact number of
 * that category's reference unit. A product may add {@link Packaging}: what
 * its own box holds.
 *
 * See {@link convert} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import { BusinessRuleViolation } from "@thomasfosterau/effect-biz/BizError";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

/** The kind of entity a unit is: what errors, events and policies name. */
export const ENTITY = "Unit";

/** The id of a unit a tenant added. */
export const UnitId = Id.make("UnitId");

/** The id of a unit a tenant added. */
export type UnitId = typeof UnitId.Type;

/**
 * What a unit measures. Units convert within one, by what they are worth in
 * its reference unit: `EA`, `KGM`, `MTR`, `MTK`, `LTR` and `SEC`. A
 * `"package"` (a box, a pallet) is worth nothing in general: each product says
 * what its own holds.
 */
export const Category = Schema.Literals([
  "count",
  "mass",
  "length",
  "area",
  "volume",
  "time",
  "package",
]);

/** What a unit measures. */
export type Category = typeof Category.Type;

const zero = BigDecimal.fromBigInt(0n);

/** A decimal greater than zero. */
export const PositiveDecimal = Decimal.Decimal.check(Schema.isGreaterThanBigDecimal(zero));

const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** How many fraction digits a quantity may have. */
const Decimals = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 12 }));

const definition = {
  /** Its code, which quantities carry: `"KGM"`. */
  code: Quantity.UnitCode,
  /** What it is called. */
  name: Text,
  /** What it measures. */
  category: Category,
  /** How many of the category's reference unit one of it is, exactly. Of a package it says nothing. */
  factor: PositiveDecimal,
  /** How many fraction digits a quantity of it may have: 0 for what is only counted whole. */
  decimals: Decimals,
};

/** A unit of measure, standard or added. */
export const Definition = Schema.Struct(definition);

/** A unit of measure, standard or added. */
export type Definition = typeof Definition.Type;

/** A unit a tenant added. */
export class Unit extends Schema.Class<Unit, { readonly brand: unique symbol }>(
  "@effect-biz-catalogue/Unit/Unit",
)({
  /** Its id. */
  id: UnitId,
  ...definition,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What adding a unit takes. */
export const CreateInput = Definition;

/** What adding a unit takes. */
export type CreateInput = typeof CreateInput.Type;

/** What updating a unit takes. What it is worth never changes: quantities are recorded in it. */
export const UpdateInput = Schema.Struct({
  /** What it is called. */
  name: Schema.optionalKey(Text),
  /** How many fraction digits a quantity of it may have. */
  decimals: Schema.optionalKey(Decimals),
});

/** What updating a unit takes. */
export type UpdateInput = typeof UpdateInput.Type;

const unit = (
  code: string,
  name: string,
  category: Category,
  factor: string,
  decimals: number,
): Definition => ({
  code: Quantity.UnitCode.make(code),
  name,
  category,
  factor: Decimal.make(factor),
  decimals,
});

/** The units every tenant has, by their UN/CEFACT Recommendation 20 codes; a package's are Recommendation 21's after an `X`. */
export const standard: ReadonlyArray<Definition> = [
  unit("EA", "each", "count", "1", 0),
  unit("C62", "one", "count", "1", 0),
  unit("PR", "pair", "count", "2", 0),
  unit("DZN", "dozen", "count", "12", 0),
  unit("GRO", "gross", "count", "144", 0),
  unit("KGM", "kilogram", "mass", "1", 6),
  unit("MGM", "milligram", "mass", "0.000001", 3),
  unit("GRM", "gram", "mass", "0.001", 3),
  unit("TNE", "tonne", "mass", "1000", 6),
  unit("LBR", "pound", "mass", "0.45359237", 6),
  unit("ONZ", "ounce", "mass", "0.028349523125", 6),
  unit("MTR", "metre", "length", "1", 6),
  unit("MMT", "millimetre", "length", "0.001", 3),
  unit("CMT", "centimetre", "length", "0.01", 4),
  unit("KMT", "kilometre", "length", "1000", 6),
  unit("INH", "inch", "length", "0.0254", 6),
  unit("FOT", "foot", "length", "0.3048", 6),
  unit("YRD", "yard", "length", "0.9144", 6),
  unit("SMI", "mile", "length", "1609.344", 6),
  unit("MTK", "square metre", "area", "1", 6),
  unit("CMK", "square centimetre", "area", "0.0001", 4),
  unit("HAR", "hectare", "area", "10000", 6),
  unit("FTK", "square foot", "area", "0.09290304", 6),
  unit("LTR", "litre", "volume", "1", 6),
  unit("MLT", "millilitre", "volume", "0.001", 3),
  unit("MTQ", "cubic metre", "volume", "1000", 6),
  unit("GLL", "gallon (US)", "volume", "3.785411784", 6),
  unit("GLI", "gallon (UK)", "volume", "4.54609", 6),
  unit("SEC", "second", "time", "1", 3),
  unit("MIN", "minute", "time", "60", 4),
  unit("HUR", "hour", "time", "3600", 6),
  unit("DAY", "day", "time", "86400", 6),
  unit("WEE", "week", "time", "604800", 6),
  unit("XBG", "bag", "package", "1", 0),
  unit("XBX", "box", "package", "1", 0),
  unit("XCS", "case", "package", "1", 0),
  unit("XCT", "carton", "package", "1", 0),
  unit("XPK", "pack", "package", "1", 0),
  unit("XPX", "pallet", "package", "1", 0),
  unit("XRO", "roll", "package", "1", 0),
];

/** Units by their codes. */
export type Units = HashMap.HashMap<Quantity.UnitCode, Definition>;

/** The {@link standard} units and these, by code. A standard unit's code is only ever its own. */
export const unitsOf = (added: ReadonlyArray<Definition>): Units =>
  HashMap.fromIterable(Arr.map([...added, ...standard], (each) => [each.code, each] as const));

/** What one of a product's own units holds: a box (`XBX`) of 12 `EA`. */
export const Pack = Schema.Struct({
  /** The unit. */
  unit: Quantity.UnitCode,
  /** How many of the product's base unit one of it is, exactly. */
  factor: PositiveDecimal,
});

/** What one of a product's own units holds. */
export type Pack = typeof Pack.Type;

/** How one product is counted: conversions of its own, which win over its units' categories. */
export interface Packaging {
  /** The unit its stock is kept in. */
  readonly baseUnit: Quantity.UnitCode;
  /** Its own conversions to that unit. */
  readonly packs: ReadonlyArray<Pack>;
}

/** An exact quotient, which a decimal may not be: a third of a dozen. */
export interface Ratio {
  /** What to multiply by. */
  readonly numerator: BigDecimal.BigDecimal;
  /** What to divide by. */
  readonly denominator: BigDecimal.BigDecimal;
}

const one = BigDecimal.fromBigInt(1n);

const times = (left: Ratio, right: Ratio): Ratio => ({
  numerator: BigDecimal.multiply(left.numerator, right.numerator),
  denominator: BigDecimal.multiply(left.denominator, right.denominator),
});

const inverse = ({ numerator, denominator }: Ratio): Ratio => ({
  numerator: denominator,
  denominator: numerator,
});

/** How many of `to` one of `from` is, when both measure the same thing. */
const withinCategory = (
  units: Units,
  from: Quantity.UnitCode,
  to: Quantity.UnitCode,
): Option.Option<Ratio> =>
  Option.flatMap(
    Option.filter(HashMap.get(units, from), ({ category }) => category !== "package"),
    (source) =>
      Option.map(
        Option.filter(HashMap.get(units, to), ({ category }) => category === source.category),
        (target) => ({ numerator: source.factor, denominator: target.factor }),
      ),
  );

/** How many of a product's base unit one of `code` is: by its own conversion, else its category, else a pack's category. */
const toBase = (
  units: Units,
  { baseUnit, packs }: Packaging,
  code: Quantity.UnitCode,
): Option.Option<Ratio> => {
  const packed = Arr.map(packs, ({ unit: pack, factor }) => ({
    pack,
    ratio: { numerator: factor, denominator: one },
  }));
  return Option.firstSomeOf([
    code === baseUnit ? Option.some({ numerator: one, denominator: one }) : Option.none(),
    Option.map(
      Arr.findFirst(packed, ({ pack }) => pack === code),
      ({ ratio }) => ratio,
    ),
    withinCategory(units, code, baseUnit),
    ...Arr.map(packed, ({ pack, ratio }) =>
      Option.map(withinCategory(units, code, pack), (within) => times(within, ratio)),
    ),
  ]);
};

/**
 * How many of `to` one of `from` is, exactly; `None` when nothing says. With a
 * product's `packaging`, its own conversions come first.
 */
export const ratio = (
  units: Units,
  from: Quantity.UnitCode,
  to: Quantity.UnitCode,
  packaging?: Packaging,
): Option.Option<Ratio> =>
  from === to
    ? Option.some({ numerator: one, denominator: one })
    : Option.orElse(
        packaging === undefined
          ? Option.none()
          : Option.zipWith(
              toBase(units, packaging, from),
              toBase(units, packaging, to),
              (source, target) => times(source, inverse(target)),
            ),
        () => withinCategory(units, from, to),
      );

/** What {@link convert} takes besides the quantity and the unit. */
export interface ConvertOptions {
  /** The product's own conversions. */
  readonly packaging?: Packaging;
  /** How to round to the unit's decimals; without it, a result with more is refused. */
  readonly rounding?: Rounding.RoundingMode;
}

/** The unit with this code, or a `catalogue.unknown-unit` violation. */
export const definitionOf = (
  units: Units,
  code: Quantity.UnitCode,
): Result.Result<Definition, BusinessRuleViolation> =>
  Result.fromOption(
    HashMap.get(units, code),
    () =>
      new BusinessRuleViolation({
        code: "catalogue.unknown-unit",
        reason: `There is no unit ${code}`,
        details: Option.some({ unit: code }),
      }),
  );

/** The violation for two units nothing converts between. */
export const undefinedConversion = (from: Quantity.UnitCode, to: Quantity.UnitCode) =>
  new BusinessRuleViolation({
    code: "catalogue.undefined-conversion",
    reason: `Nothing says how many ${to} one ${from} is`,
    details: Option.some({ from, to }),
  });

/**
 * A quantity in another unit. The result has no more fraction digits than
 * that unit allows: one that would is rounded by `rounding`, or refused
 * (`catalogue.inexact-conversion`) without it. Units nothing converts between
 * are `catalogue.undefined-conversion`.
 *
 * @example
 * ```ts
 * import { BigDecimal, Result } from "effect";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
 * import * as Unit from "@thomasfosterau/effect-biz-catalogue/Unit";
 *
 * const units = Unit.unitsOf([]);
 * const code = (text: string) => Quantity.UnitCode.make(text);
 * const amountOf = (converted: ReturnType<typeof Unit.convert>) =>
 *   Result.isSuccess(converted) ? BigDecimal.format(converted.success.amount) : converted.failure.code;
 *
 * const pounds = new Quantity.Quantity({ amount: Decimal.make("10"), unit: code("LBR") });
 * console.log(amountOf(Unit.convert(units, pounds, code("KGM")))); // "catalogue.inexact-conversion"
 * console.log(amountOf(Unit.convert(units, pounds, code("KGM"), { rounding: "half-even" }))); // "4.535924"
 *
 * // This product's dozen is a baker's.
 * const packaging = { baseUnit: code("EA"), packs: [{ unit: code("DZN"), factor: Decimal.make("13") }] };
 * const dozen = new Quantity.Quantity({ amount: Decimal.make("2"), unit: code("DZN") });
 * console.log(amountOf(Unit.convert(units, dozen, code("EA"), { packaging }))); // "26"
 * ```
 */
export const convert = (
  units: Units,
  quantity: Quantity.Quantity,
  to: Quantity.UnitCode,
  { packaging, rounding }: ConvertOptions = {},
): Result.Result<Quantity.Quantity, BusinessRuleViolation> =>
  Result.gen(function* () {
    const { decimals } = yield* definitionOf(units, to);
    const found = yield* Result.fromOption(ratio(units, quantity.unit, to, packaging), () =>
      undefinedConversion(quantity.unit, to),
    );
    const numerator = BigDecimal.multiply(quantity.amount, found.numerator);
    // A unit's factor is never zero, so there is always a quotient.
    const amount = Option.getOrElse(
      Decimal.divide(
        numerator,
        found.denominator,
        new Rounding.RoundingPolicy({ mode: rounding ?? "to-zero", scale: decimals }),
      ),
      () => zero,
    );
    const isExact = BigDecimal.equals(BigDecimal.multiply(amount, found.denominator), numerator);
    return isExact || rounding !== undefined
      ? new Quantity.Quantity({ amount, unit: to })
      : yield* Result.fail(
          new BusinessRuleViolation({
            code: "catalogue.inexact-conversion",
            reason: `${BigDecimal.format(quantity.amount)} ${quantity.unit} is not a whole number of ${to} at ${decimals} decimals`,
            details: Option.some({ from: quantity.unit, to }),
          }),
        );
  });
