/**
 * What may be chosen together: rules that are data, each with the reason a
 * person is given when it stops them.
 *
 * See {@link holds} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Decimal from "../Decimal.js";
import * as Formula from "./Formula.js";

/** The most parts a condition may have, parts of parts included. */
export const maxParts = 50;

/** That an option is chosen. */
export interface Chosen {
  /** What kind of condition it is. */
  readonly _tag: "Chosen";
  /** The option's group. */
  readonly group: Formula.Code;
  /** The option. */
  readonly option: Formula.Code;
}

/** That a group's number is no less than one and no more than another. */
export interface Between<D = BigDecimal.BigDecimal> {
  /** What kind of condition it is. */
  readonly _tag: "Between";
  /** The group, which is one of numbers. */
  readonly group: Formula.Code;
  /** The least it is: any unless given. */
  readonly minimum?: D;
  /** The most it is: any unless given. */
  readonly maximum?: D;
}

/** That every one of several conditions holds, or that some of them do. */
export interface Of<C> {
  /** Whether all of them must hold. */
  readonly _tag: "Every" | "Some";
  /** The several. `Every` of none holds, and `Some` of none does not. */
  readonly of: ReadonlyArray<C>;
}

/** That a condition does not hold. */
export interface Not<C> {
  /** What kind of condition it is. */
  readonly _tag: "Not";
  /** The one that does not. */
  readonly condition: C;
}

/** Something that what is chosen does or does not meet. */
export type Condition = Chosen | Between | Of<Condition> | Not<Condition>;

/** A condition as JSON, its decimals as text. */
export type EncodedCondition =
  | Chosen
  | Between<string>
  | Of<EncodedCondition>
  | Not<EncodedCondition>;

const Part = Schema.suspend((): Schema.Codec<Condition, EncodedCondition> => Node);

const Node: Schema.Codec<Condition, EncodedCondition> = Schema.Union([
  Schema.TaggedStruct("Chosen", { group: Formula.Code, option: Formula.Code }),
  Schema.TaggedStruct("Between", {
    group: Formula.Code,
    minimum: Schema.optionalKey(Decimal.Decimal),
    maximum: Schema.optionalKey(Decimal.Decimal),
  }),
  Schema.TaggedStruct("Every", { of: Schema.Array(Part) }),
  Schema.TaggedStruct("Some", { of: Schema.Array(Part) }),
  Schema.TaggedStruct("Not", { condition: Part }),
]).annotate({ identifier: "ConfiguratorConditionPart" });

const partsOf = (condition: Condition): ReadonlyArray<Condition> =>
  Match.valueTags(condition, {
    Chosen: () => [],
    Between: () => [],
    Every: ({ of }) => of,
    Some: ({ of }) => of,
    Not: ({ condition: part }) => [part],
  });

const sizeOf = (condition: Condition): number =>
  Array.reduce(partsOf(condition), 1, (size, part) => size + sizeOf(part));

/** Something that what is chosen does or does not meet. */
export const Condition = Node.check(
  Schema.makeFilter((condition: Condition) => sizeOf(condition) <= maxParts, {
    identifier: "ConfiguratorCondition",
    title: "Condition",
    description: "Something that what is chosen does or does not meet",
    expected: `a condition of at most ${maxParts} parts`,
  }),
);

/** What a condition asks about, part by part. */
export const askedBy = (condition: Condition): ReadonlyArray<Chosen | Between> =>
  Predicate.isTagged(condition, "Chosen") || Predicate.isTagged(condition, "Between")
    ? [condition]
    : Array.flatMap(partsOf(condition), askedBy);

/** What a condition is asked of. */
export interface Choices {
  /** Whether an option of a group is chosen. */
  readonly isChosen: (group: Formula.Code, option: Formula.Code) => boolean;
  /** The number of a group. */
  readonly numberOf: (group: Formula.Code) => BigDecimal.BigDecimal;
}

/**
 * Whether what is chosen meets a condition.
 *
 * @example
 * ```ts
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Rule from "@thomasfosterau/effect-biz/configurator/Rule";
 *
 * const isLongAndGlass: Rule.Condition = {
 *   _tag: "Every",
 *   of: [
 *     { _tag: "Chosen", group: "top", option: "glass" },
 *     { _tag: "Between", group: "width", minimum: Decimal.make("1500") },
 *   ],
 * };
 * const holds = Rule.holds(isLongAndGlass, {
 *   isChosen: (group, option) => group === "top" && option === "glass",
 *   numberOf: () => Decimal.make("1200"),
 * });
 * console.log(holds); // false
 * ```
 */
export const holds = (condition: Condition, choices: Choices): boolean =>
  Match.valueTags(condition, {
    Chosen: ({ group, option }) => choices.isChosen(group, option),
    Between: ({ group, minimum, maximum }) => {
      const value = choices.numberOf(group);
      return (
        (minimum === undefined || BigDecimal.isGreaterThanOrEqualTo(value, minimum)) &&
        (maximum === undefined || BigDecimal.isLessThanOrEqualTo(value, maximum))
      );
    },
    Every: ({ of }) => Array.every(of, (part: Condition) => holds(part, choices)),
    Some: ({ of }) => Array.some(of, (part: Condition) => holds(part, choices)),
    Not: ({ condition: part }) => !holds(part, choices),
  });

const rule = {
  /** When it holds: always unless given. */
  when: Schema.optionalKey(Condition),
  /** The group it is about. */
  group: Formula.Code,
  /** Why, in words for whoever is choosing: `"A glass top needs steel legs"`. */
  reason: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(500)),
};

const Options = Schema.NonEmptyArray(Formula.Code);

/**
 * A rule about one group:
 *
 * - `Requires` has one of some options chosen;
 * - `Excludes` has none of some options chosen;
 * - `Limits` has a number be no less than one formula and no more than another.
 */
export const Rule = Schema.Union([
  Schema.TaggedStruct("Requires", {
    ...rule,
    /** The options, of which one or more must be chosen. */
    options: Options,
  }),
  Schema.TaggedStruct("Excludes", {
    ...rule,
    /** The options that must not be chosen. */
    options: Options,
  }),
  Schema.TaggedStruct("Limits", {
    ...rule,
    /** The least the number may be: what its group allows unless given. */
    minimum: Schema.optionalKey(Formula.Formula),
    /** The most the number may be: what its group allows unless given. */
    maximum: Schema.optionalKey(Formula.Formula),
  }),
]);

/** A rule about one group. */
export type Rule = typeof Rule.Type;
