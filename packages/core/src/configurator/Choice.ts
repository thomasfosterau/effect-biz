/**
 * What somebody chose about a configurable product, and what is said of it:
 * what is wrong with it, and what else may be chosen now.
 *
 * See {@link Choices} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Schema from "effect/Schema";
import * as Quote from "../catalogue/Quote.js";
import * as Decimal from "../Decimal.js";
import { Code } from "./Formula.js";

/** The options chosen in a group, none included. */
export const OptionsChosen = Schema.Struct({
  /** The group. */
  group: Code,
  /** The options. */
  options: Schema.Array(Code).check(Schema.isMaxLength(200)),
});

/** The options chosen in a group. */
export type OptionsChosen = typeof OptionsChosen.Type;

/** The number chosen in a group. */
export const NumberChosen = Schema.Struct({
  /** The group. */
  group: Code,
  /** The number. */
  value: Decimal.Decimal,
});

/** The number chosen in a group. */
export type NumberChosen = typeof NumberChosen.Type;

/** What was chosen in one group. */
export const Choice = Schema.Union([OptionsChosen, NumberChosen]);

/** What was chosen in one group. */
export type Choice = typeof Choice.Type;

/**
 * What was chosen, once for each group. A group that is left out has its
 * default.
 *
 * @example
 * ```ts
 * import { Option, Schema } from "effect";
 * import * as Choice from "@thomasfosterau/effect-biz/configurator/Choice";
 *
 * const decode = Schema.decodeUnknownOption(Choice.Choices);
 * const width = { group: "width", value: "1800" };
 * console.log(Option.isSome(decode([width, { group: "top", options: ["oak"] }]))); // true
 * console.log(Option.isSome(decode([width, width]))); // false
 * ```
 */
export const Choices = Schema.Array(Choice).check(
  Schema.isMaxLength(100),
  Schema.makeFilter(
    (choices: ReadonlyArray<Choice>) =>
      Array.dedupe(Array.map(choices, ({ group }) => group)).length === choices.length,
    {
      identifier: "ConfiguratorChoices",
      title: "Choices",
      description: "What was chosen, once for each group",
      expected: "one choice for each group",
    },
  ),
);

/** What was chosen, once for each group. */
export type Choices = typeof Choices.Type;

/** Something that keeps a configuration from being made. */
export const Problem = Schema.Struct({
  /** The group it is about, if it is about one. */
  group: Schema.OptionFromNullOr(Code),
  /** The option it is about, if it is about one. */
  option: Schema.OptionFromNullOr(Code),
  /** Why, in words for whoever is choosing. */
  reason: Schema.String,
});

/** Something that keeps a configuration from being made. */
export type Problem = typeof Problem.Type;

/** An option that may not be chosen with the rest of what is. */
export const Unavailable = Schema.Struct({
  /** Its group. */
  group: Code,
  /** The option. */
  option: Code,
  /** Why not, in words for whoever is choosing. */
  reason: Schema.String,
});

/** An option that may not be chosen with the rest of what is. */
export type Unavailable = typeof Unavailable.Type;

/** What a number may be with the rest of what is chosen. */
export const Range = Schema.Struct({
  /** Its group. */
  group: Code,
  /** The least. */
  minimum: Decimal.Decimal,
  /** The most. When it is less than the least, no number will do. */
  maximum: Decimal.Decimal,
});

/** What a number may be with the rest of what is chosen. */
export type Range = typeof Range.Type;

/** What is said of some choices: everything that a page to choose on needs. */
export const Checked = Schema.Struct({
  /** What is chosen, with the defaults of the groups that were left out. */
  choices: Choices,
  /** What was chosen, in words: `"Width 1800 mm, Top Oak"`. */
  description: Schema.String,
  /** What is wrong with it: nothing when it may be made. */
  problems: Schema.Array(Problem),
  /** The options that may not be chosen now. */
  unavailable: Schema.Array(Unavailable),
  /** What each number may be now. */
  ranges: Schema.Array(Range),
  /** What it costs, when that was asked for and nothing is wrong with it. */
  quote: Schema.OptionFromNullOr(Quote.Quote),
});

/** What is said of some choices. */
export type Checked = typeof Checked.Type;
