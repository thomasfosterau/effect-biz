/** Whether a configurable product hangs together: what its formulas, rules and effects name is there. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as BizError from "../../BizError.js";
import type * as ConfigurableProduct from "../ConfigurableProduct.js";
import * as Formula from "../Formula.js";
import * as Rule from "../Rule.js";

/** What of a configurable product says how it is configured. */
export type Model = Pick<
  ConfigurableProduct.ConfigurableProduct,
  "groups" | "rules" | "effects" | "operations"
>;

type Path = ReadonlyArray<string | number>;

interface Fault {
  readonly path: Path;
  readonly message: string;
}

const fault = (path: Path, message: string): Fault => ({ path, message });

/** Every set of effects that a product has, and where it is. */
export const effectsOf = ({
  groups,
  effects,
}: Pick<Model, "groups" | "effects">): ReadonlyArray<{
  readonly path: Path;
  readonly effects: ConfigurableProduct.Effects;
}> => [
  { path: ["effects"], effects },
  ...Array.flatMap(groups, (group, index) =>
    Predicate.isTagged(group, "Number")
      ? [{ path: ["groups", index, "effects"], effects: group.effects ?? {} }]
      : Array.map(group.options, (option, at) => ({
          path: ["groups", index, "options", at, "effects"],
          effects: option.effects ?? {},
        })),
  ),
];

/** A fault for each code that one before it has. */
const repeated = (codes: ReadonlyArray<string>, path: Path): ReadonlyArray<Fault> =>
  Array.flatMap(codes, (code, index) =>
    codes.indexOf(code) < index ? [fault([...path, index, "code"], `${code} is there twice`)] : [],
  );

/** Whether a number is as many whole steps from the least. */
export const isOnStep = (
  { minimum, step }: Pick<ConfigurableProduct.NumberGroup, "minimum" | "step">,
  value: BigDecimal.BigDecimal,
): boolean =>
  step === undefined ||
  BigDecimal.isZero(BigDecimal.remainderUnsafe(BigDecimal.subtract(value, minimum), step));

const faultsOfNumber = (group: ConfigurableProduct.NumberGroup, path: Path) => {
  const { minimum, maximum, default: chosen = minimum } = group;
  if (BigDecimal.isGreaterThan(minimum, maximum)) {
    return [fault([...path, "maximum"], "It is less than the minimum")];
  }
  const isWithin =
    BigDecimal.isGreaterThanOrEqualTo(chosen, minimum) &&
    BigDecimal.isLessThanOrEqualTo(chosen, maximum);
  return isWithin && isOnStep(group, chosen)
    ? []
    : [fault([...path, "default"], "It is out of range, or between two steps")];
};

const faultsOfOptions = (group: ConfigurableProduct.OptionGroup, path: Path) => {
  const defaults = Array.filter(group.options, ({ isDefault = false }) => isDefault);
  return [
    ...repeated(
      Array.map(group.options, ({ code }) => code),
      [...path, "options"],
    ),
    ...(defaults.length > 1 && group.isMultiple !== true
      ? [fault([...path, "options"], "Only one option is chosen, so only one is the default")]
      : []),
  ];
};

/** What keeps a product from being configured, each at its place. */
const faultsOf = ({ groups, rules, effects, operations }: Model): ReadonlyArray<Fault> => {
  const numbers = HashSet.fromIterable(
    Array.flatMap(groups, (group) => (Predicate.isTagged(group, "Number") ? [group.code] : [])),
  );
  const options = HashMap.fromIterable(
    Array.flatMap(groups, (group) =>
      Predicate.isTagged(group, "Options")
        ? [
            [
              group.code,
              HashSet.fromIterable(Array.map(group.options, ({ code }) => code)),
            ] as const,
          ]
        : [],
    ),
  );
  const codes = HashSet.fromIterable(Array.map(operations, ({ code }) => code));

  const ofNumber = (code: string, path: Path) =>
    HashSet.has(numbers, code) ? [] : [fault(path, `There is no number ${code}`)];
  const ofOption = (group: string, option: string, path: Path) =>
    Option.exists(HashMap.get(options, group), HashSet.has(option))
      ? []
      : [fault(path, `There is no option ${option} in ${group}`)];
  const ofFormula = (path: Path, formula?: Formula.Formula) =>
    formula === undefined
      ? []
      : Array.flatMap(Array.dedupe(Formula.groupsOf(formula)), (code) => ofNumber(code, path));
  const ofOperation = (path: Path, code?: string) =>
    code === undefined || HashSet.has(codes, code)
      ? []
      : [fault(path, `There is no operation ${code}`)];

  const ofEffects = (path: Path, each: ConfigurableProduct.Effects) => [
    ...Array.flatMap(each.prices ?? [], ({ times }, index) =>
      ofFormula([...path, "prices", index, "times"], times),
    ),
    ...Array.flatMap(each.components ?? [], ({ quantity, operation }, index) => [
      ...ofFormula([...path, "components", index, "quantity"], quantity),
      ...ofOperation([...path, "components", index, "operation"], operation),
    ]),
    ...Array.flatMap(each.operations ?? [], ({ code, setupMinutes, runMinutes }, index) => [
      ...ofOperation([...path, "operations", index, "code"], code),
      ...ofFormula([...path, "operations", index, "setupMinutes"], setupMinutes),
      ...ofFormula([...path, "operations", index, "runMinutes"], runMinutes),
    ]),
  ];
  const ofCondition = (path: Path, condition?: Rule.Condition) =>
    condition === undefined
      ? []
      : Array.flatMap(Rule.askedBy(condition), (asked) =>
          Predicate.isTagged(asked, "Chosen")
            ? ofOption(asked.group, asked.option, path)
            : ofNumber(asked.group, path),
        );
  const ofRuleOptions = (
    { group, options: named }: { readonly group: string; readonly options: ReadonlyArray<string> },
    path: Path,
  ) =>
    Array.flatMap(named, (option, index) => ofOption(group, option, [...path, "options", index]));

  return [
    ...repeated(
      Array.map(groups, ({ code }) => code),
      ["groups"],
    ),
    ...repeated(
      Array.map(operations, ({ code }) => code),
      ["operations"],
    ),
    ...Array.flatMap(groups, (group, index) =>
      Predicate.isTagged(group, "Number")
        ? faultsOfNumber(group, ["groups", index])
        : faultsOfOptions(group, ["groups", index]),
    ),
    ...Array.flatMap(operations, ({ setupMinutes, runMinutes }, index) => [
      ...ofFormula(["operations", index, "setupMinutes"], setupMinutes),
      ...ofFormula(["operations", index, "runMinutes"], runMinutes),
    ]),
    ...Array.flatMap(effectsOf({ groups, effects }), (each) => ofEffects(each.path, each.effects)),
    ...Array.flatMap(rules, (rule, index) => {
      const path = ["rules", index];
      return [
        ...ofCondition([...path, "when"], rule.when),
        ...Match.valueTags(rule, {
          Requires: (each) => ofRuleOptions(each, path),
          Excludes: (each) => ofRuleOptions(each, path),
          Limits: ({ group, minimum, maximum }) => [
            ...ofNumber(group, [...path, "group"]),
            ...ofFormula([...path, "minimum"], minimum),
            ...ofFormula([...path, "maximum"], maximum),
          ],
        }),
      ];
    }),
  ];
};

/** Refuses a product with any fault, and names them all. */
export const check = (model: Model): Result.Result<void, BizError.ValidationError> => {
  const faults = faultsOf(model);
  return Array.isReadonlyArrayNonEmpty(faults)
    ? Result.fail(
        new BizError.ValidationError({
          issues: Array.map(faults, (each) => new BizError.Issue(each)),
        }),
      )
    : Result.void;
};
