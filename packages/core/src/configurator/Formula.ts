/**
 * A formula: how an amount is worked out from the numbers that were chosen,
 * such as the area of a table's top from its width and its depth. It is data,
 * and every step of it is exact.
 *
 * See {@link evaluate} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Decimal from "../Decimal.js";

/** The most parts a formula may have, parts of parts included. */
export const maxParts = 50;

/**
 * What names a group of a product's choices, an option or an operation, such
 * as `"top"` or `"OAK-32"`: letters, digits, `.`, `_` and `-`.
 */
export const Code = Schema.String.check(
  Schema.isMaxLength(50),
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
).annotate({
  identifier: "ConfiguratorCode",
  title: "Code",
  description: "What names a group of choices or an option, such as top",
});

/** What names a group of a product's choices, an option or an operation. */
export type Code = typeof Code.Type;

/** An amount that does not change. */
export interface Value {
  /** What kind of formula it is. */
  readonly _tag: "Value";
  /** The amount. */
  readonly value: BigDecimal.BigDecimal;
}

/** The number chosen in a group. */
export interface Input {
  /** What kind of formula it is. */
  readonly _tag: "Input";
  /** The group, which is one of numbers. */
  readonly group: Code;
}

/** One number from several: all of them added or multiplied, or the least or the greatest of them. */
export interface Of<F> {
  /** What is made of them. */
  readonly _tag: "Sum" | "Product" | "Least" | "Greatest";
  /** The several, one or more. */
  readonly of: readonly [F, ...ReadonlyArray<F>];
}

/** What is left of one number after another is taken off. */
export interface Difference<F> {
  /** What kind of formula it is. */
  readonly _tag: "Difference";
  /** What it is taken off. */
  readonly from: F;
  /** What is taken off. */
  readonly less: F;
}

/** How many times one amount goes into a number, as a whole number. */
export interface Count<F> {
  /** What kind of formula it is. */
  readonly _tag: "Count";
  /** The number. */
  readonly of: F;
  /** The amount, more than zero: 600 for a leg every 600 mm. */
  readonly per: BigDecimal.BigDecimal;
  /** Whether a part of one counts as one, or as none. */
  readonly round: "up" | "down";
}

/** How an amount is worked out from the numbers chosen. */
export type Formula = Value | Input | Of<Formula> | Difference<Formula> | Count<Formula>;

/** A formula as JSON, its decimals as text. */
export type Encoded =
  | { readonly _tag: "Value"; readonly value: string }
  | Input
  | Of<Encoded>
  | Difference<Encoded>
  | {
      readonly _tag: "Count";
      readonly of: Encoded;
      readonly per: string;
      readonly round: "up" | "down";
    };

/** A decimal greater than zero. */
export const Positive = Decimal.Decimal.check(
  Schema.makeFilter((value: BigDecimal.BigDecimal) => BigDecimal.isPositive(value), {
    identifier: "PositiveDecimal",
    title: "Positive decimal",
    description: "A decimal greater than zero",
    expected: "a decimal greater than zero",
  }),
);

const Part = Schema.suspend((): Schema.Codec<Formula, Encoded> => Node);

const severalOf = <Tag extends "Sum" | "Product" | "Least" | "Greatest">(tag: Tag) =>
  Schema.TaggedStruct(tag, { of: Schema.NonEmptyArray(Part) });

const Node: Schema.Codec<Formula, Encoded> = Schema.Union([
  Schema.TaggedStruct("Value", { value: Decimal.Decimal }),
  Schema.TaggedStruct("Input", { group: Code }),
  severalOf("Sum"),
  severalOf("Product"),
  severalOf("Least"),
  severalOf("Greatest"),
  Schema.TaggedStruct("Difference", { from: Part, less: Part }),
  Schema.TaggedStruct("Count", {
    of: Part,
    per: Positive,
    round: Schema.Literals(["up", "down"]),
  }),
]).annotate({ identifier: "ConfiguratorFormulaPart" });

/** The formulas that one is made of, one level down. */
const partsOf = (formula: Formula): ReadonlyArray<Formula> =>
  Match.valueTags(formula, {
    Value: () => [],
    Input: () => [],
    Sum: ({ of }) => of,
    Product: ({ of }) => of,
    Least: ({ of }) => of,
    Greatest: ({ of }) => of,
    Difference: ({ from, less }) => [from, less],
    Count: ({ of }) => [of],
  });

const sizeOf = (formula: Formula): number =>
  Array.reduce(partsOf(formula), 1, (size, part) => size + sizeOf(part));

/** How an amount is worked out from the numbers chosen. */
export const Formula = Node.check(
  Schema.makeFilter((formula: Formula) => sizeOf(formula) <= maxParts, {
    identifier: "ConfiguratorFormula",
    title: "Formula",
    description: "How an amount is worked out from the numbers chosen",
    expected: `a formula of at most ${maxParts} parts`,
  }),
);

/** The groups whose numbers a formula needs. */
export const groupsOf = (formula: Formula): ReadonlyArray<Code> =>
  Predicate.isTagged(formula, "Input")
    ? [formula.group]
    : Array.flatMap(partsOf(formula), groupsOf);

/** How many times `per` goes into a number, as a whole number. */
const countOf = (
  value: BigDecimal.BigDecimal,
  per: BigDecimal.BigDecimal,
  round: "up" | "down",
): BigDecimal.BigDecimal => {
  const left = BigDecimal.remainderUnsafe(value, per);
  const whole = BigDecimal.divideUnsafe(BigDecimal.subtract(value, left), per);
  if (BigDecimal.isZero(left)) return whole;
  // The remainder has the sign of the number: what is left of -7 by 2 is -1.
  if (round === "up")
    return BigDecimal.isNegative(left) ? whole : BigDecimal.sum(whole, Decimal.one);
  return BigDecimal.isNegative(left) ? BigDecimal.subtract(whole, Decimal.one) : whole;
};

/**
 * What a formula comes to, with what each group's number is.
 *
 * @example
 * ```ts
 * import { BigDecimal } from "effect";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Formula from "@thomasfosterau/effect-biz/configurator/Formula";
 *
 * // Square metres, from millimetres.
 * const area: Formula.Formula = {
 *   _tag: "Product",
 *   of: [
 *     { _tag: "Input", group: "width" },
 *     { _tag: "Input", group: "depth" },
 *     { _tag: "Value", value: Decimal.make("0.000001") },
 *   ],
 * };
 * const chosen = { width: Decimal.make("1800"), depth: Decimal.make("900") };
 * const metres = Formula.evaluate(area, (group) =>
 *   group === "width" ? chosen.width : chosen.depth,
 * );
 * console.log(BigDecimal.format(metres)); // "1.62"
 * ```
 */
export const evaluate = (
  formula: Formula,
  input: (group: Code) => BigDecimal.BigDecimal,
): BigDecimal.BigDecimal => {
  const of = (part: Formula) => evaluate(part, input);
  const several = (
    [first, ...rest]: Of<Formula>["of"],
    combine: (one: BigDecimal.BigDecimal, other: BigDecimal.BigDecimal) => BigDecimal.BigDecimal,
  ) => Array.reduce(rest, of(first), (all, part) => combine(all, of(part)));
  return BigDecimal.normalize(
    Match.valueTags(formula, {
      Value: ({ value }) => value,
      Input: ({ group }) => input(group),
      Sum: ({ of: parts }) => several(parts, BigDecimal.sum),
      Product: ({ of: parts }) => several(parts, BigDecimal.multiply),
      Least: ({ of: parts }) => several(parts, BigDecimal.min),
      Greatest: ({ of: parts }) => several(parts, BigDecimal.max),
      Difference: ({ from, less }) => BigDecimal.subtract(of(from), of(less)),
      Count: ({ of: part, per, round }) => countOf(of(part), per, round),
    }),
  );
};
