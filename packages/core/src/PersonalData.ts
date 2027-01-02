/**
 * The annotation that marks a schema's value as personal data.
 *
 * A module marks each such field with {@link annotate}, naming its
 * {@link DataClass}. An annotated field is never logged, put in an error or
 * emitted in an event; {@link isPersonal} is how a helper that serialises a
 * value finds out. See {@link annotate} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";

/** The kinds of personal data, which redaction, retention and access rules differ by. */
export const DataClass = Schema.Literals([
  "contact",
  "identity",
  "sensitive-health",
  "tax-identifier",
  "financial",
  "employment",
]);

/** A kind of personal data. */
export type DataClass = typeof DataClass.Type;

/** The annotation key the class is stored under. */
const KEY = "@effect-biz/PersonalData";

/**
 * Marks a schema's value as personal data of a class.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as PersonalData from "@thomasfosterau/effect-biz/PersonalData";
 *
 * const Contact = Schema.Struct({
 *   id: Schema.String,
 *   email: Schema.String.pipe(PersonalData.annotate("contact")),
 * });
 *
 * console.log(PersonalData.isPersonal(Contact.fields.id)); // false
 * console.log(PersonalData.isPersonal(Contact)); // true: one of its fields is
 * console.log(PersonalData.classOf(Contact.fields.email)); // Some("contact")
 * ```
 */
export const annotate =
  (dataClass: DataClass) =>
  <S extends Schema.Top>(schema: S): S["Rebuild"] =>
    schema.annotate({ [KEY]: dataClass });

const isDataClass = Schema.is(DataClass);

const classOfAst = (ast: SchemaAST.AST): Option.Option<DataClass> =>
  Option.liftPredicate(SchemaAST.resolve(ast)?.[KEY], isDataClass);

/** The class a schema itself is annotated with (not one of its fields). */
export const classOf = (schema: Schema.Top): Option.Option<DataClass> => classOfAst(schema.ast);

/** The schemas directly inside a schema: its fields, elements, members or type parameters. */
const childrenOf = Match.type<SchemaAST.AST>().pipe(
  Match.withReturnType<ReadonlyArray<SchemaAST.AST>>(),
  Match.tags({
    Declaration: ({ typeParameters }) => typeParameters,
    Objects: ({ propertySignatures, indexSignatures }) => [
      ...Array.map(propertySignatures, ({ type }) => type),
      ...Array.flatMap(indexSignatures, ({ parameter, type }) => [parameter, type]),
    ],
    Arrays: ({ elements, rest }) => [...elements, ...rest],
    Union: ({ types }) => types,
    Suspend: ({ thunk }) => [thunk()],
  }),
  Match.orElse(() => []),
);

/** Whether an AST or anything inside it is annotated; `seen` ends a recursive schema. */
const isPersonalAst = (ast: SchemaAST.AST, seen: ReadonlyArray<SchemaAST.AST>): boolean =>
  !seen.includes(ast) &&
  Predicate.some([
    (node: SchemaAST.AST) => Option.isSome(classOfAst(node)),
    (node: SchemaAST.AST) =>
      Array.some(childrenOf(node), (child) => isPersonalAst(child, [...seen, node])),
  ])(ast);

/** Whether a schema, or any field, element or member inside it, is annotated as personal data. */
export const isPersonal = (schema: Schema.Top): boolean => isPersonalAst(schema.ast, []);

/** What a redaction takes out: the values of every class but these. */
type Revealed = ReadonlyArray<DataClass>;

/** Whether an AST is itself of a class that is not revealed. */
const isHidden = (ast: SchemaAST.AST, reveal: Revealed): boolean =>
  Option.exists(classOfAst(ast), (dataClass) => !reveal.includes(dataClass));

/** Whether an AST, or anything inside it on its decoded side or its encoded one, is hidden. */
const hides = (
  ast: SchemaAST.AST,
  reveal: Revealed,
  seen: ReadonlyArray<SchemaAST.AST> = [],
): boolean =>
  !seen.includes(ast) &&
  (isHidden(ast, reveal) ||
    Array.some([...childrenOf(ast), ...Array.map(ast.encoding ?? [], ({ to }) => to)], (child) =>
      hides(child, reveal, [...seen, ast]),
    ));

const isAbsent = Predicate.or(SchemaAST.isNull, SchemaAST.isUndefined);

/** The one AST that a value's JSON is described by, where that is not the value's own: `None` when unknown. */
const describedBy = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> =>
  Option.match(Array.head(ast.encoding ?? []), {
    // A class is encoded as its fields are. What another transformation makes of them is unknown.
    onSome: ({ to }) =>
      Option.liftPredicate(
        to,
        () =>
          ast.encoding?.length === 1 &&
          SchemaAST.isDeclaration(ast) &&
          ast.typeParameters[0] === to,
      ),
    onNone: () =>
      Match.value(ast).pipe(
        Match.tag("Suspend", ({ thunk }) => Option.some(thunk())),
        // `NullOr` and `optional`: one member, or nothing.
        Match.tag("Union", ({ types }) => {
          const [member, ...others] = Array.filter(types, (type) => !isAbsent(type));
          return Array.isReadonlyArrayEmpty(others)
            ? Option.fromUndefinedOr(member)
            : Option.none();
        }),
        Match.orElse(() => Option.none()),
      ),
  });

/** Whether an object's encoded form may leave a field of this type out. */
const canOmit = (ast: SchemaAST.AST): boolean =>
  Option.match(Array.last(ast.encoding ?? []), {
    onNone: () => ast.context?.isOptional === true,
    onSome: ({ to }) => canOmit(to),
  });

const isList = (json: Schema.Json): json is ReadonlyArray<Schema.Json> => Array.isArray(json);

const isRecord = (json: Schema.Json): json is Schema.JsonObject =>
  Predicate.isObject(json) && !isList(json);

/** A list without what its items hide. */
const redactList = (
  { elements, rest }: SchemaAST.Arrays,
  reveal: Revealed,
  json: ReadonlyArray<Schema.Json>,
): Schema.Json =>
  Array.map(json, (value, index) =>
    Array.get(elements, index).pipe(
      Option.orElse(() => (rest.length === 1 ? Array.head(rest) : Option.none())),
      Option.flatMap((item) => redactAst(item, reveal, value)),
      Option.getOrNull,
    ),
  );

/** An object without what its fields hide, and without any that the schema does not describe. */
const redactObject = (
  { propertySignatures, indexSignatures }: SchemaAST.Objects,
  reveal: Revealed,
  json: Schema.JsonObject,
): Schema.Json => {
  const others =
    indexSignatures.length === 1
      ? Array.filter(indexSignatures, ({ parameter }) => !hides(parameter, reveal))
      : [];
  return Record.filterMap(json, (value, key) =>
    Option.match(
      Array.findFirst(
        [...propertySignatures, ...others],
        (field) => !("name" in field) || field.name === key,
      ),
      {
        onNone: () => Result.failVoid,
        onSome: ({ type }) =>
          Option.match(redactAst(type, reveal, value), {
            onNone: () => (canOmit(type) ? Result.failVoid : Result.succeed<Schema.Json>(null)),
            onSome: Result.succeed,
          }),
      },
    ),
  );
};

/** A value's JSON without what it hides: `None` when that is all of it, or cannot be told apart. */
const redactAst = (
  ast: SchemaAST.AST,
  reveal: Revealed,
  json: Schema.Json,
): Option.Option<Schema.Json> => {
  if (json === null || !hides(ast, reveal)) {
    return Option.some(json);
  }
  if (isHidden(ast, reveal)) {
    return Option.none();
  }
  if (ast.encoding === undefined && SchemaAST.isArrays(ast) && isList(json)) {
    return Option.some(redactList(ast, reveal, json));
  }
  if (ast.encoding === undefined && SchemaAST.isObjects(ast) && isRecord(json)) {
    return Option.some(redactObject(ast, reveal, json));
  }

  return Option.flatMap(describedBy(ast), (described) => redactAst(described, reveal, json));
};

/**
 * Takes the personal data out of a value's JSON, for what sends it out of the
 * system: the function that redacts what `schema` encodes, but for the classes
 * in `reveal`. A field that is annotated is absent where the schema allows it,
 * and `null` otherwise. Where a transformation leaves no telling which part is
 * personal, the whole of what it makes is taken out.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as PersonalData from "@thomasfosterau/effect-biz/PersonalData";
 *
 * const Contact = Schema.Struct({
 *   id: Schema.String,
 *   email: Schema.String.pipe(PersonalData.annotate("contact")),
 *   taxNumber: Schema.optionalKey(Schema.String.pipe(PersonalData.annotate("tax-identifier"))),
 * });
 * const json = { id: "c-1", email: "jane@example.com", taxNumber: "123" };
 *
 * console.log(PersonalData.redactor(Contact)(json)); // { id: "c-1", email: null }
 * console.log(PersonalData.redactor(Contact, ["contact"])(json)); // { id: "c-1", email: "jane@example.com" }
 * ```
 */
export const redactor =
  (schema: Schema.Top, reveal: ReadonlyArray<DataClass> = []) =>
  (json: Schema.Json): Schema.Json =>
    Option.getOrNull(redactAst(schema.ast, reveal, json));
