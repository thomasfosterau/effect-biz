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
      ...Array.map(indexSignatures, ({ type }) => type),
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
