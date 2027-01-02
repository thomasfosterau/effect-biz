/** What choices come to: whether they may be made, and the price, the materials and the work of them. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as ConfiguredPrices from "../../catalogue/ConfiguredPrices.js";
import * as Decimal from "../../Decimal.js";
import type * as BillOfMaterials from "../../manufacturing/BillOfMaterials.js";
import type * as Routing from "../../manufacturing/Routing.js";
import * as Money from "../../Money.js";
import * as Quantity from "../../Quantity.js";
import type * as Choice from "../Choice.js";
import type * as ConfigurableProduct from "../ConfigurableProduct.js";
import * as Formula from "../Formula.js";
import * as Rule from "../Rule.js";
import { isOnStep, type Model } from "./model.js";

const { format } = BigDecimal;

/** What was chosen in a group, or its default: the options in the group's order. */
type Settled =
  | {
      readonly group: ConfigurableProduct.OptionGroup;
      readonly options: ReadonlyArray<ConfigurableProduct.Option>;
    }
  | {
      readonly group: ConfigurableProduct.NumberGroup;
      readonly value: BigDecimal.BigDecimal;
    };

/** What was chosen in every group of a model, and what is said of it. */
export interface Resolved extends Pick<
  Choice.Checked,
  "choices" | "description" | "problems" | "unavailable" | "ranges"
> {
  readonly settled: ReadonlyArray<Settled>;
}

const isNumber = (choice: Choice.Choice): choice is Choice.NumberChosen =>
  Predicate.hasProperty(choice, "value");

const hasOptions = (choice: Choice.Choice): choice is Choice.OptionsChosen => !isNumber(choice);

const problem = (reason: string, group?: string, option?: string): Choice.Problem => ({
  group: Option.fromUndefinedOr(group),
  option: Option.fromUndefinedOr(option),
  reason,
});

const settledOptions = (
  group: ConfigurableProduct.OptionGroup,
  choice: Option.Option<Choice.OptionsChosen>,
): readonly [Settled, ReadonlyArray<Choice.Problem>] => {
  const { code, name, isMultiple = false, isRequired = false } = group;
  const options = Option.match(choice, {
    onNone: () => Array.filter(group.options, ({ isDefault = false }) => isDefault),
    onSome: (chosen) =>
      Array.filter(group.options, (option) => Array.contains(chosen.options, option.code)),
  });
  const unknown = Array.filter(
    Option.match(choice, { onNone: () => [], onSome: (chosen) => chosen.options }),
    (each) => !Array.some(group.options, (option) => option.code === each),
  );
  return [
    { group, options },
    [
      ...Array.map(unknown, (each) => problem(`${name} has no option ${each}`, code, each)),
      ...(isMultiple
        ? []
        : Array.map(Array.drop(options, 1), (each) =>
            problem(`Only one option of ${name} may be chosen`, code, each.code),
          )),
      ...(isRequired && Array.isReadonlyArrayEmpty(options)
        ? [problem(`Choose an option of ${name}`, code)]
        : []),
    ],
  ];
};

/** A number with its unit: `"1800 mm"`. */
const withUnit = (
  { unit }: Pick<ConfigurableProduct.NumberGroup, "unit">,
  value: BigDecimal.BigDecimal,
) => [format(value), ...(unit === undefined ? [] : [unit])].join(" ");

const isWithin = (
  { minimum, maximum }: Pick<Choice.Range, "minimum" | "maximum">,
  value: BigDecimal.BigDecimal,
) =>
  BigDecimal.isGreaterThanOrEqualTo(value, minimum) &&
  BigDecimal.isLessThanOrEqualTo(value, maximum);

const settledNumber = (
  group: ConfigurableProduct.NumberGroup,
  choice: Option.Option<Choice.NumberChosen>,
): readonly [Settled, ReadonlyArray<Choice.Problem>] => {
  const { code, name, minimum, maximum, step } = group;
  const value = BigDecimal.normalize(
    Option.match(choice, {
      onNone: () => group.default ?? minimum,
      onSome: (chosen) => chosen.value,
    }),
  );
  return [
    { group, value },
    [
      ...(isWithin(group, value)
        ? []
        : [
            problem(
              `${name} is from ${withUnit(group, minimum)} to ${withUnit(group, maximum)}`,
              code,
            ),
          ]),
      ...(step === undefined || isOnStep(group, value)
        ? []
        : [
            problem(
              `${name} goes up from ${withUnit(group, minimum)} by ${withUnit(group, step)}`,
              code,
            ),
          ]),
    ],
  ];
};

/** What was chosen in each group; a choice of the wrong kind is no choice. */
const settle = (
  { groups }: Pick<Model, "groups">,
  choices: Choice.Choices,
): readonly [ReadonlyArray<Settled>, ReadonlyArray<Choice.Problem>] => {
  const each = Array.map(groups, (group) => {
    const choice = Array.findFirst(choices, (one) => one.group === group.code);
    const isOther = Option.exists(
      choice,
      (one) => isNumber(one) !== Predicate.isTagged(group, "Number"),
    );
    const [settled, problems] = Predicate.isTagged(group, "Number")
      ? settledNumber(group, Option.filter(choice, isNumber))
      : settledOptions(group, Option.filter(choice, hasOptions));
    return [
      settled,
      isOther
        ? [
            problem(
              Predicate.isTagged(group, "Number")
                ? `${group.name} is a number`
                : `${group.name} has options`,
              group.code,
            ),
          ]
        : problems,
    ] as const;
  });
  const unknown = Array.filter(
    choices,
    ({ group }) => !Array.some(groups, ({ code }) => code === group),
  );
  return [
    Array.map(each, ([settled]) => settled),
    [
      ...Array.map(unknown, ({ group }) => problem(`There is no ${group} to choose`, group)),
      ...Array.flatMap(each, ([, problems]) => problems),
    ],
  ];
};

/** What the conditions and formulas of a model are asked of. */
const answersOf = (settled: ReadonlyArray<Settled>): Rule.Choices => {
  const byGroup = HashMap.fromIterable(
    Array.map(settled, (each) => [each.group.code, each] as const),
  );
  return {
    isChosen: (group, option) => {
      return Option.exists(
        HashMap.get(byGroup, group),
        (each) => "options" in each && Array.some(each.options, ({ code }) => code === option),
      );
    },
    // A model names only numbers that it has.
    numberOf: (group) => {
      return Option.match(HashMap.get(byGroup, group), {
        onNone: () => Decimal.zero,
        onSome: (each) => ("value" in each ? each.value : Decimal.zero),
      });
    },
  };
};

const applied = (model: Model, settled: ReadonlyArray<Settled>) => {
  const answers = answersOf(settled);
  const inForce = Array.filter(
    model.rules,
    ({ when }) => when === undefined || Rule.holds(when, answers),
  );
  const chosenAmong = (group: string, options: ReadonlyArray<string>) =>
    Array.filter(options, (option) => answers.isChosen(group, option));
  const valueOf = (formula: Formula.Formula) => Formula.evaluate(formula, answers.numberOf);

  const ranges = Array.flatMap(settled, (each) => {
    if ("options" in each) return [];
    const { group } = each;
    const limits = Array.flatMap(inForce, (rule) =>
      Predicate.isTagged(rule, "Limits") && rule.group === group.code ? [rule] : [],
    );
    const narrowed = Array.reduce(
      limits,
      { minimum: group.minimum, maximum: group.maximum },
      (range, { minimum, maximum }) => ({
        minimum:
          minimum === undefined ? range.minimum : BigDecimal.max(range.minimum, valueOf(minimum)),
        maximum:
          maximum === undefined ? range.maximum : BigDecimal.min(range.maximum, valueOf(maximum)),
      }),
    );
    return [{ group: group.code, ...narrowed }];
  });

  const problems = Array.flatMap(inForce, (rule) =>
    Match.valueTags(rule, {
      Requires: ({ group, options, reason }) =>
        Array.isReadonlyArrayEmpty(chosenAmong(group, options)) ? [problem(reason, group)] : [],
      Excludes: ({ group, options, reason }) =>
        Array.map(chosenAmong(group, options), (option) => problem(reason, group, option)),
      Limits: ({ group, minimum, maximum, reason }) => {
        const value = answers.numberOf(group);
        const isLess = minimum !== undefined && BigDecimal.isLessThan(value, valueOf(minimum));
        const isMore = maximum !== undefined && BigDecimal.isGreaterThan(value, valueOf(maximum));
        return isLess || isMore ? [problem(reason, group)] : [];
      },
    }),
  );

  /** The options of a group of which one is chosen that a rule leaves no room for. */
  const others = (group: string, options: ReadonlyArray<string>) =>
    Array.flatMap(model.groups, (each) =>
      Predicate.isTagged(each, "Options") && each.code === group && each.isMultiple !== true
        ? Array.filter(
            Array.map(each.options, ({ code }) => code),
            (code) => !Array.contains(options, code),
          )
        : [],
    );
  const unavailable = Array.flatMap(inForce, (rule) =>
    Predicate.isTagged(rule, "Limits")
      ? []
      : Array.map(
          Predicate.isTagged(rule, "Excludes") ? rule.options : others(rule.group, rule.options),
          (option) => ({ group: rule.group, option, reason: rule.reason }),
        ),
  );

  return {
    problems,
    ranges,
    unavailable: Array.dedupeWith(
      unavailable,
      (one, other) => one.group === other.group && one.option === other.option,
    ),
  };
};

const descriptionOf = (settled: ReadonlyArray<Settled>): string => {
  const parts = Array.flatMap(settled, (each) => {
    if ("value" in each) return [`${each.group.name} ${withUnit(each.group, each.value)}`];
    return Array.isReadonlyArrayEmpty(each.options)
      ? []
      : [`${each.group.name} ${Array.map(each.options, ({ name }) => name).join(" and ")}`];
  });
  return Array.isReadonlyArrayEmpty(parts) ? "Without options" : parts.join(", ");
};

/** What was chosen, with the defaults of the rest, and everything there is to say of it. */
export const resolve = (model: Model, choices: Choice.Choices): Resolved => {
  const [settled, problems] = settle(model, choices);
  const rules = applied(model, settled);

  return {
    settled,
    choices: Array.map(settled, (each) =>
      "value" in each
        ? { group: each.group.code, value: each.value }
        : { group: each.group.code, options: Array.map(each.options, ({ code }) => code) },
    ),
    description: descriptionOf(settled),
    ...rules,
    problems: [...problems, ...rules.problems],
  };
};

/** What one of the product's base unit is made from and how, and what its options add to its price. */
export interface Recipe {
  readonly components: ReadonlyArray<BillOfMaterials.ComponentInput>;
  readonly operations: ReadonlyArray<Routing.OperationInput>;
  readonly additions: ReadonlyArray<ConfiguredPrices.Addition>;
}

/** The effects of what was chosen, each with what it is called and the group it is of. */
const effectsIn = (model: Model, settled: ReadonlyArray<Settled>) => [
  { text: "Configured", group: undefined, effects: model.effects },
  ...Array.flatMap(settled, (each) =>
    "value" in each
      ? [
          {
            text: `${each.group.name} ${withUnit(each.group, each.value)}`,
            group: each.group.code,
            effects: each.group.effects ?? {},
          },
        ]
      : Array.map(each.options, ({ name, effects = {} }) => ({
          text: `${each.group.name} ${name}`,
          group: each.group.code,
          effects,
        })),
  ),
];

/** What the choices come to, or what about them comes to less than nothing. */
export const recipeOf = (
  model: Model,
  { settled }: Pick<Resolved, "settled">,
): Result.Result<Recipe, Array.NonEmptyReadonlyArray<Choice.Problem>> => {
  const { numberOf } = answersOf(settled);
  const valueOf = (formula?: Formula.Formula) =>
    formula === undefined ? Decimal.zero : Formula.evaluate(formula, numberOf);
  const found = effectsIn(model, settled);

  const additions = Array.flatMap(found, ({ text, effects }) =>
    Array.map(effects.prices ?? [], ({ name = text, amounts, times }) => ({
      text: name,
      amounts: Array.map(amounts, (amount) =>
        times === undefined ? amount : Money.multiply(amount, valueOf(times)),
      ),
    })),
  );

  const used = Array.flatMap(found, ({ text, group, effects }) =>
    Array.map(effects.components ?? [], ({ quantity, unit, ...rest }) => ({
      text,
      group,
      amount: valueOf(quantity),
      component: { ...rest, unit },
    })),
  );
  const components = Array.filter(used, ({ amount }) => !BigDecimal.isZero(amount));

  const work = Array.flatMap(found, ({ group, effects }) =>
    Array.map(effects.operations ?? [], (effect) => ({ group, effect })),
  );
  const operations = Array.flatMap(
    model.operations,
    ({ code, isOptional = false, setupMinutes, runMinutes, ...rest }) => {
      const added = Array.filter(work, ({ effect }) => effect.code === code);
      const isNeeded =
        !isOptional ||
        Array.isReadonlyArrayNonEmpty(added) ||
        Array.some(components, ({ component }) => component.operation === code);
      const total = (field: "setupMinutes" | "runMinutes", base?: Formula.Formula) =>
        BigDecimal.sumAll([
          valueOf(base),
          ...Array.map(added, ({ effect }) => valueOf(effect[field])),
        ]);
      return isNeeded
        ? [
            {
              ...rest,
              code,
              setupMinutes: total("setupMinutes", setupMinutes),
              runMinutes: total("runMinutes", runMinutes),
            },
          ]
        : [];
    },
  );

  const problems = [
    ...Array.flatMap(components, ({ amount, group, text }) =>
      BigDecimal.isNegative(amount)
        ? [problem(`${text} would use less than nothing of a component`, group)]
        : [],
    ),
    ...Array.flatMap(operations, (each) =>
      BigDecimal.isNegative(each.setupMinutes) || BigDecimal.isNegative(each.runMinutes)
        ? [problem(`${each.code} would take less than no time`)]
        : [],
    ),
  ];
  return Array.isReadonlyArrayNonEmpty(problems)
    ? Result.fail(problems)
    : Result.succeed({
        components: Array.map(components, ({ amount, component: { unit, ...rest } }) => ({
          ...rest,
          quantity: new Quantity.Quantity({ amount, unit }),
        })),
        operations,
        additions,
      });
};

const encodeKey = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.Json)));

/**
 * What choices are told apart by: the same text for the same choices, in
 * whatever order they or the model's groups are. A group with nothing chosen
 * says nothing, so that one added later changes no configuration without it.
 */
export const keyOf = (modelId: string, { settled }: Pick<Resolved, "settled">): string => {
  const chosen = Array.flatMap(settled, (each): ReadonlyArray<readonly [string, Schema.Json]> => {
    const { code } = each.group;
    if ("value" in each) return [[code, format(each.value)]];
    const options = Array.map(each.options, (option) => option.code);
    return Array.isReadonlyArrayEmpty(options) ? [] : [[code, Array.sort(options, String.Order)]];
  });
  return encodeKey([modelId, Array.sortWith(chosen, ([code]) => code, String.Order)]);
};
