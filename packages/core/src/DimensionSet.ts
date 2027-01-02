/**
 * Dimensions on a line of a document or a journal: what its figures are told
 * apart by beside its account, such as a cost centre or a project.
 *
 * A set names a value for each of some dimensions. The `./dimensions` module
 * keeps the dimensions and their values, and says which a line has; whatever
 * carries a set passes it on unchanged.
 *
 * See {@link DimensionSet} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Id from "./Id.js";

/**
 * What names a dimension, such as `"cost-centre"`: lower-case letters, digits
 * and hyphens, beginning with a letter. It never changes.
 */
export const Code = Schema.String.check(
  Schema.isMaxLength(50),
  Schema.isPattern(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/),
).annotate({
  identifier: "DimensionCode",
  title: "Dimension code",
  description: "What names a dimension, such as cost-centre",
});

/** What names a dimension. */
export type Code = typeof Code.Type;

/** The id of a value of a dimension: one cost centre, or one project. */
export const ValueId = Id.make("DimensionValueId");

/** The id of a value of a dimension. */
export type ValueId = typeof ValueId.Type;

/** The most dimensions that one set names. */
export const maxDimensions = 20;

const isCode = Schema.is(Code);

/**
 * A value for each of some dimensions, by the dimension's code. Nothing here
 * checks that they exist.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
 *
 * const perth = DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-000000000001");
 * const isSet = Schema.is(DimensionSet.DimensionSet);
 *
 * console.log(isSet({ "cost-centre": perth })); // true
 * console.log(isSet({ "Cost centre": perth })); // false
 * ```
 */
export const DimensionSet = Schema.Record(Schema.String, ValueId).check(
  Schema.isMaxProperties(maxDimensions),
  Schema.makeFilter(
    (set: Readonly<Record<string, string>>) => Array.every(Record.keys(set), isCode),
    {
      identifier: "DimensionSet",
      title: "Dimensions",
      description: "A value for each of some dimensions, by the dimension's code",
      expected: "values by the codes of their dimensions",
    },
  ),
);

/** A value for each of some dimensions, by the dimension's code. */
export type DimensionSet = typeof DimensionSet.Type;

/** A set that names none. */
export const empty: DimensionSet = {};

/**
 * The field of a line that has dimensions: none, in a line that was kept
 * before its document had any, or that is made without them.
 */
export const Field = DimensionSet.pipe(
  Schema.withConstructorDefault(Effect.succeed(empty)),
  Schema.withDecodingDefaultKey(Effect.succeed(empty)),
);

/**
 * {@link Field} for a record that has a column for its dimensions, where no
 * dimensions are `None`, as they are in rows that were kept before it.
 */
export const OptionalField = Schema.OptionFromNullOr(DimensionSet).pipe(
  Schema.withConstructorDefault(Effect.succeedNone),
);

/** What such a field holds. */
export type OptionalField = typeof OptionalField.Type;

/** What an {@link OptionalField} holds for a line's dimensions: `None` for a set that names none. */
export const optional = (set?: DimensionSet): Option.Option<DimensionSet> =>
  Option.filter(Option.fromUndefinedOr(set), (each) => !Record.isEmptyReadonlyRecord(each));

/**
 * Text that is the same for two sets when they name the same values, whatever
 * the order they name them in: to group or sort lines by.
 *
 * @example
 * ```ts
 * import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
 *
 * const [perth, tower] = ["1", "2"].map((end) =>
 *   DimensionSet.ValueId.make(`0190a6e4-1c2d-7abc-8def-00000000000${end}`),
 * );
 * const one = DimensionSet.keyOf({ "cost-centre": perth, project: tower });
 * console.log(one === DimensionSet.keyOf({ project: tower, "cost-centre": perth })); // true
 * ```
 */
export const keyOf = (set: DimensionSet): string =>
  Array.join(
    Array.sort(
      Array.map(Record.toEntries(set), ([code, valueId]) => `${code}=${valueId}`),
      O.String,
    ),
    ";",
  );
