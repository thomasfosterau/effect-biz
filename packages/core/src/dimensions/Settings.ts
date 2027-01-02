/**
 * What a company asks of dimensions: whose default comes first, which a
 * document has to have, and which values go together.
 *
 * `./Resolution` applies them to a document.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import type * as BizError from "../BizError.js";
import * as DimensionSet from "../DimensionSet.js";
import * as Id from "../Id.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Tenancy from "../Tenancy.js";
import type * as Dimension from "./Dimension.js";
import type * as DimensionValue from "./DimensionValue.js";
import { violation } from "./internal/rules.js";

/** The entity kind of a company's settings in events, errors and policies. */
export const ENTITY = "DimensionSettings";

/** The id of a company's settings. */
export const SettingsId = Id.make("DimensionSettingsId");

/** The id of a company's settings. */
export type SettingsId = typeof SettingsId.Type;

/**
 * What a line or its document is about, which may have defaults: the product,
 * the customer or supplier, the employee, or the warehouse.
 */
export const Source = Schema.Literals(["product", "party", "employee", "warehouse"]);

/** What a line or its document is about, which may have defaults. */
export type Source = typeof Source.Type;

const Precedence = Schema.Array(Source).check(Schema.isUnique());

/** A dimension that lines have to have. */
export const Requirement = Schema.Struct({
  /** The dimension's code. */
  dimension: DimensionSet.Code,
  /** The types of document whose lines have to have it, such as `"sales.order"`; every type when left out. */
  documentTypes: Schema.optionalKey(
    Schema.Array(NumberSequence.DocumentType).check(Schema.isMaxLength(200)),
  ),
});

/** A dimension that lines have to have. */
export type Requirement = typeof Requirement.Type;

/** Any of some values of a dimension, or a value that is part of one. */
export const Choice = Schema.Struct({
  /** The dimension's code. */
  dimension: DimensionSet.Code,
  /** The values. */
  valueIds: Schema.Array(DimensionSet.ValueId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(500),
  ),
});

/** Any of some values of a dimension, or a value that is part of one. */
export type Choice = typeof Choice.Type;

/** Values that go together: a line that has the one needs the other. */
export const Combination = Schema.Struct({
  /** What a line has for the rule to be about it. */
  when: Choice,
  /** What it then has to have as well. */
  needs: Choice,
});

/** Values that go together. */
export type Combination = typeof Combination.Type;

const Requirements = Schema.Array(Requirement).check(Schema.isMaxLength(200));

const Combinations = Schema.Array(Combination).check(Schema.isMaxLength(500));

/** What a company asks of dimensions. */
export class Settings extends Schema.Class<Settings, { readonly brand: unique symbol }>(
  "@effect-biz/dimensions/Settings/Settings",
)({
  /** Its id. */
  id: SettingsId,
  /** The company, which has one of these. */
  companyId: Tenancy.CompanyId,
  /**
   * Whose default a line gets, the first of these that has one. What the line
   * or its document says comes before them, and the company's own default
   * after. A source that is left out gives none.
   */
  precedence: Precedence,
  /** What a line gets that nothing else gives a value. */
  defaults: DimensionSet.DimensionSet,
  /** What lines have to have. */
  required: Requirements,
  /** Which values go together. */
  combinations: Combinations,
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** What a company that has set nothing has: defaults in the order of `Source`, and nothing required. */
export const unset: Pick<Settings, "precedence" | "defaults" | "required" | "combinations"> = {
  precedence: Source.literals,
  defaults: DimensionSet.empty,
  required: [],
  combinations: [],
};

/** What to set; what is left out stays as it is. */
export const ConfigureInput = Schema.Struct({
  /** Whose default a line gets, the first of these that has one. */
  precedence: Schema.optionalKey(Precedence),
  /** Every default of the company's own. */
  defaults: Schema.optionalKey(DimensionSet.DimensionSet),
  /** Everything that lines have to have. */
  required: Schema.optionalKey(Requirements),
  /** Every combination. */
  combinations: Schema.optionalKey(Combinations),
});

/** What to set. */
export type ConfigureInput = typeof ConfigureInput.Type;

/** Every value that some settings name, by the code of the dimension they name it for. */
const choicesIn = ({ defaults = {}, combinations = [] }: ConfigureInput): ReadonlyArray<Choice> => [
  ...Array.map(Record.toEntries(defaults), ([dimension, valueId]) => ({
    dimension,
    valueIds: [valueId] as const,
  })),
  ...Array.flatMap(combinations, ({ when, needs }) => [when, needs]),
];

/** The ids of every value that some settings name. */
export const valuesIn = (input: ConfigureInput): ReadonlyArray<DimensionSet.ValueId> =>
  Array.dedupe(Array.flatMap(choicesIn(input), ({ valueIds }) => valueIds));

/**
 * Refuses a dimension that the tenant does not have
 * (`dimensions.unknown-dimension`), and a value that is not one of the
 * dimension it is named for (`dimensions.unknown-value`).
 */
export const check = (
  input: ConfigureInput,
  /** The tenant's dimensions. */
  dimensions: ReadonlyArray<Pick<Dimension.Dimension, "id" | "code">>,
  /** The values of {@link valuesIn}, or more. */
  values: ReadonlyArray<Pick<DimensionValue.DimensionValue, "id" | "dimensionId">>,
): Result.Result<void, BizError.BusinessRuleViolation> => {
  const ids = HashMap.fromIterable(Array.map(dimensions, ({ id, code }) => [code, id] as const));
  const owners = HashMap.fromIterable(
    Array.map(values, ({ id, dimensionId }) => [id, dimensionId] as const),
  );
  const choices = choicesIn(input);
  const unknown = Array.findFirst(
    [
      ...Array.map(choices, ({ dimension }) => dimension),
      ...Array.map(input.required ?? [], ({ dimension }) => dimension),
    ],
    (code) => !HashMap.has(ids, code),
  );
  if (Option.isSome(unknown)) {
    return Result.fail(
      violation("unknown-dimension", `There is no dimension ${unknown.value}`, {
        dimension: unknown.value,
      }),
    );
  }
  const astray = Array.findFirst(
    Array.flatMap(choices, ({ dimension, valueIds }) =>
      Array.map(valueIds, (valueId) => ({ dimension, valueId })),
    ),
    ({ dimension, valueId }) =>
      !Option.exists(HashMap.get(owners, valueId), (owner) =>
        Option.contains(HashMap.get(ids, dimension), owner),
      ),
  );
  return Option.match(astray, {
    onNone: () => Result.void,
    onSome: ({ dimension, valueId }) =>
      Result.fail(
        violation("unknown-value", `${dimension} has no such value`, { dimension, valueId }),
      ),
  });
};
