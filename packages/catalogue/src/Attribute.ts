/**
 * The attribute model: what a product's variants differ in (size, colour),
 * and the values each may have.
 *
 * See {@link valueOf} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Arr from "effect/Array";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The kind of entity an attribute is: what errors, events and policies name. */
export const ENTITY = "Attribute";

/** An attribute's id. */
export const AttributeId = Id.make("AttributeId");

/** An attribute's id. */
export type AttributeId = typeof AttributeId.Type;

const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** The code of an attribute's value, which generated SKUs end with: `"XL"`. */
export const ValueCode = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9]+$/));

/** The code of an attribute's value. */
export type ValueCode = typeof ValueCode.Type;

/** One value an attribute may have. */
export const Value = Schema.Struct({
  /** Its code, unique within the attribute. */
  code: ValueCode,
  /** What it is called: `"Extra large"`. */
  name: Text,
});

/** One value an attribute may have. */
export type Value = typeof Value.Type;

const Values = Schema.NonEmptyArray(Value).check(
  Schema.makeFilter(
    (values: ReadonlyArray<Value>) =>
      Arr.dedupe(Arr.map(values, ({ code }) => code)).length === values.length,
    {
      identifier: "AttributeValues",
      title: "Attribute values",
      description: "Values with codes of their own",
      expected: "values with codes of their own",
    },
  ),
);

/** Something variants differ in. */
export class Attribute extends Schema.Class<Attribute, { readonly brand: unique symbol }>(
  "@effect-biz-catalogue/Attribute/Attribute",
)({
  /** Its id. */
  id: AttributeId,
  /** What it is called: `"Size"`. */
  name: Text,
  /** The values it may have, in the order to show them. */
  values: Values,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What creating an attribute takes. */
export const CreateInput = Schema.Struct({
  /** What it is called. */
  name: Text,
  /** The values it may have, in the order to show them. */
  values: Values,
});

/** What creating an attribute takes. */
export type CreateInput = typeof CreateInput.Type;

/** What updating an attribute takes. */
export const UpdateInput = Schema.Struct({
  /** What it is called. */
  name: Schema.optionalKey(Text),
  /** All its values. None it has may be left out: variants name them. */
  values: Schema.optionalKey(Values),
});

/** What updating an attribute takes. */
export type UpdateInput = typeof UpdateInput.Type;

/**
 * One of an attribute's values, by code.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as Attribute from "@thomasfosterau/effect-biz-catalogue/Attribute";
 *
 * const size = { values: [{ code: "S", name: "Small" }, { code: "L", name: "Large" }] };
 * console.log(Option.map(Attribute.valueOf(size, "L"), ({ name }) => name)); // Some("Large")
 * ```
 */
export const valueOf = (
  { values }: { readonly values: ReadonlyArray<Value> },
  code: string,
): Option.Option<Value> => Arr.findFirst(values, (value) => value.code === code);
