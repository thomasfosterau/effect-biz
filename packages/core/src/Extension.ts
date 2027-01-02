/**
 * Extension fields: a host application's own typed fields on this family's
 * entities (a party's loyalty tier, a product's hazard class), without
 * forking a schema.
 *
 * An extensible entity carries {@link Extensions}: JSON values by namespace,
 * one namespace per extension. The host defines each with {@link make}, from
 * the entity's kind, a namespace and a schema, and lists them in
 * {@link layer}. A service validates every write through the
 * {@link ExtensionRegistry}, which refuses a namespace nobody registered; the
 * host reads a value back, decoded and typed, with the definition's `get`, and
 * finds entities by its fields with `where`.
 *
 * A definition whose schema holds personal data (`./PersonalData`) is left
 * out of domain events ({@link ExtensionRegistry}'s `publishable`).
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as BizError from "./BizError.js";
import type * as Page from "./Page.js";
import * as PersonalData from "./PersonalData.js";

/** An extensible entity's extension values, encoded as JSON, by namespace. */
export const Extensions = Schema.Record(Schema.String, Schema.Json);

/** An extensible entity's extension values, encoded as JSON, by namespace. */
export type Extensions = typeof Extensions.Type;

/** Any extension definition, as {@link layer} lists them. */
export interface Any {
  /** The kind of entity it extends: `"Party"`. */
  readonly entity: string;
  /** Its namespace, the host's own: `"acme.loyalty"`. */
  readonly namespace: string;
  /** The value's schema, encoded to JSON. */
  readonly codec: Schema.Codec<unknown, Schema.Json>;
}

/** A host's extension of one kind of entity, with values `A`. */
export interface Extension<A> extends Any {
  /** The {@link Extensions} holding this value, to write with an entity. */
  readonly of: (value: A) => Effect.Effect<Extensions, BizError.ValidationError>;
  /** The entity's value, decoded; `None` when it has none. */
  readonly get: (entity: {
    readonly extensions: Extensions;
  }) => Effect.Effect<Option.Option<A>, BizError.ValidationError>;
}

/** A value of JSON that a query compares by. */
export type Scalar = string | number | boolean;

/**
 * A condition on the fields of one extension, for a query's `extensions`:
 * every field must hold one of its values. Only an extension's `where` makes
 * one, so it names no field the extension lacks.
 */
export interface Condition {
  /** The extension. */
  readonly extension: Any;
  /** Each field with the values allowed, encoded as they are stored. */
  readonly fields: ReadonlyArray<{ readonly name: string; readonly values: ReadonlyArray<Scalar> }>;
}

/** A field's value as a caller compares it: `Page.Key`, or an `Option` of one. */
export type Comparable = Page.Key | Option.Option<Page.Key>;

/** The fields of `A` a query can compare, each with the value it must equal or a list of those it may. */
export type Where<A> = {
  readonly [K in keyof A as Exclude<A[K], undefined> extends Comparable ? K : never]?:
    | Extract<A[K], Comparable>
    | ReadonlyArray<Extract<A[K], Comparable>>;
};

/** An {@link Extension} whose value is a struct, so that a query can filter by its fields. */
export interface StructExtension<A> extends Extension<A> {
  /**
   * The condition that every field given equals its value, or one of its
   * values when it is a list; an entity without the field does not match. A
   * value its schema refuses, or one stored as `null` or left out (`None`),
   * is a `ValidationError`.
   */
  readonly where: (fields: Where<A>) => Effect.Effect<Condition, BizError.ValidationError>;
}

/** The fields of a struct schema that needs no services. */
interface Fields {
  readonly [name: string]: Schema.Top & {
    readonly DecodingServices: never;
    readonly EncodingServices: never;
  };
}

const isScalar = Predicate.or(
  Predicate.or(Predicate.isString, Predicate.isBoolean),
  Predicate.isNumber,
);

/** A name SQLite cannot quote in a JSON path. */
const unquotable = /["\\\p{Cc}]/u;

/** One value of a field, encoded as the whole struct would encode it. */
const encodeField = (namespace: string, name: string, schema: Fields[string], value: Comparable) =>
  Schema.encodeUnknownEffect(Schema.toCodecJson(Schema.Struct({ [name]: schema })))({
    [name]: value,
  }).pipe(
    failedAt(namespace),
    Effect.flatMap((encoded) =>
      Effect.fromOption(
        Predicate.hasProperty(encoded, name)
          ? Option.liftPredicate(isScalar)(encoded[name])
          : Option.none(),
        () => BizError.invalid(["extensions", namespace, name], "Not a value to compare to"),
      ),
    ),
  );

const conditionOf = Effect.fnUntraced(function* (
  extension: Any,
  schemas: Fields,
  where: Readonly<Partial<Record<string, Comparable | ReadonlyArray<Comparable>>>>,
) {
  const { namespace } = extension;
  const fields = yield* Effect.forEach(
    Record.toEntries(Record.filter(where, Predicate.isNotUndefined)),
    ([name, given]) =>
      Effect.gen(function* () {
        const schema = yield* Effect.fromOption(
          Option.filter(Record.get({ ...schemas }, name), () => !unquotable.test(namespace + name)),
          () => BizError.invalid(["extensions", namespace, name], "Not a field to filter by"),
        );
        const values = yield* Effect.forEach(
          Array.ensure(given),
          (value) => encodeField(namespace, name, schema, value),
          { concurrency: 1 },
        );

        return { name, values };
      }),
    { concurrency: 1 },
  );

  return { extension, fields };
});

/** Whether an entity's extensions meet every condition. What every implementation's `find` must agree with. */
export const matches = (extensions: Extensions, conditions: ReadonlyArray<Condition>): boolean =>
  Array.every(conditions, ({ extension, fields }) => {
    const stored = Option.filter(Record.get(extensions, extension.namespace), Predicate.isObject);
    return Array.every(fields, ({ name, values }) =>
      Option.exists(
        Option.flatMap(stored, (value) => Record.get({ ...value }, name)),
        (value) => Array.some(values, (each) => each === value),
      ),
    );
  });

/** A failure to code a value, its paths from the entity's root. */
const failedAt = (namespace: string) =>
  Effect.mapError((error: Schema.SchemaError) =>
    BizError.at(BizError.fromSchemaError(error), ["extensions", namespace]),
  );

/** What {@link make} defines an extension from. */
export interface Options<S> {
  /** The kind of entity it extends: `"Party"`. */
  readonly entity: string;
  /** Its namespace, the host's own: `"acme.loyalty"`. */
  readonly namespace: string;
  /** The value's schema; a struct's fields can be filtered by. */
  readonly schema: S;
}

/**
 * Defines an extension of a kind of entity.
 *
 * @example
 * ```ts
 * import { Effect, Option, Schema } from "effect";
 * import * as Extension from "@thomasfosterau/effect-biz/Extension";
 *
 * const Loyalty = Extension.make({
 *   entity: "Party",
 *   namespace: "acme.loyalty",
 *   schema: Schema.Struct({ tier: Schema.Literals(["silver", "gold"]), since: Schema.DateTimeUtcFromString }),
 * });
 *
 * // For a query: `parties.find({ extensions: [yield* Loyalty.where({ tier: "gold" })] })`.
 * const { fields } = Effect.runSync(Loyalty.where({ tier: "gold" }));
 * console.log(fields); // [{ name: "tier", values: ["gold"] }]
 *
 * const program = Effect.gen(function* () {
 *   const registry = yield* Extension.ExtensionRegistry;
 *   const extensions = yield* registry.validate("Party", {
 *     "acme.loyalty": { tier: "gold", since: "2026-01-01T00:00:00.000Z" },
 *   });
 *   const loyalty = yield* Loyalty.get({ extensions });
 *   const refused = yield* Effect.flip(registry.validate("Party", { "acme.loyalty": { tier: "tin" } }));
 *   return [Option.map(loyalty, ({ tier }) => tier), refused._tag];
 * });
 *
 * console.log(Effect.runSync(program.pipe(Effect.provide(Extension.layer([Loyalty])))));
 * // [Some("gold"), "ValidationError"]
 * ```
 */
export function make<S extends Fields[string] & { readonly fields: Fields }>(
  options: Options<S>,
): StructExtension<S["Type"]>;
export function make<A, I>(options: Options<Schema.Codec<A, I>>): Extension<A>;
export function make<A, I>(
  options: Options<Schema.Codec<A, I> & { readonly fields?: Fields }>,
): Extension<A> {
  const codec = Schema.toCodecJson(options.schema);
  const encode = Schema.encodeEffect(codec);
  const decode = Schema.decodeEffect(codec);
  const definition: Any = { entity: options.entity, namespace: options.namespace, codec };
  const { fields = {} } = options.schema;
  const extension: StructExtension<A> = {
    ...definition,
    where: (where) => conditionOf(definition, fields, where),
    of: (value) =>
      encode(value).pipe(
        Effect.map((json) => ({ [options.namespace]: json })),
        failedAt(options.namespace),
      ),
    get: ({ extensions }) =>
      Option.match(Record.get(extensions, options.namespace), {
        onNone: () => Effect.succeedNone,
        onSome: (json) => decode(json).pipe(Effect.asSome, failedAt(options.namespace)),
      }),
  };
  return extension;
}

/** The extensions the host registered, which a service checks its writes against. */
export class ExtensionRegistry extends Context.Service<
  ExtensionRegistry,
  {
    /** The extension registered for a kind of entity under a namespace. */
    readonly find: (entity: string, namespace: string) => Option.Option<Any>;
    /**
     * The extensions as they are stored, each valid under its schema. A
     * value its schema refuses, or a namespace not registered for the kind of
     * entity, is a `ValidationError` addressed from the entity's root.
     */
    readonly validate: (
      entity: string,
      extensions: Extensions,
    ) => Effect.Effect<Extensions, BizError.ValidationError>;
    /** The extensions a domain event may carry: registered, and holding no personal data. */
    readonly publishable: (entity: string, extensions: Extensions) => Extensions;
    /**
     * Refuses a query's condition on an extension that is not registered for
     * the kind of entity, with a `ValidationError` at `extensions.<index>`.
     */
    readonly checkConditions: (
      entity: string,
      conditions?: ReadonlyArray<Condition>,
    ) => Effect.Effect<void, BizError.ValidationError>;
  }
>()("@effect-biz/Extension/ExtensionRegistry") {}

const registryOf = (definitions: ReadonlyArray<Any>): ExtensionRegistry["Service"] => {
  const of = (entity: string) => Array.filter(definitions, (each) => each.entity === entity);
  /** A kind of entity's extensions, each namespace optional. */
  const schemaOf = (entity: string) =>
    Schema.Struct(
      Record.fromEntries(
        Array.map(
          of(entity),
          ({ namespace, codec }) => [namespace, Schema.optionalKey(codec)] as const,
        ),
      ),
    );
  return ExtensionRegistry.of({
    find: (entity, namespace) =>
      Array.findFirst(of(entity), (each) => each.namespace === namespace),
    validate: (entity, extensions) => {
      // A struct of no fields takes any value whole, so it refuses no namespace itself.
      const unknown = Array.isReadonlyArrayNonEmpty(of(entity)) ? [] : Record.keys(extensions);
      if (Array.isReadonlyArrayNonEmpty(unknown)) {
        return Effect.fail(
          new BizError.ValidationError({
            issues: Array.map(
              unknown,
              (namespace) =>
                new BizError.Issue({
                  path: ["extensions", namespace],
                  message: "No extension is registered under this namespace",
                }),
            ),
          }),
        );
      }
      const schema = schemaOf(entity);
      return Schema.decodeEffect(schema)(extensions, {
        errors: "all",
        onExcessProperty: "error",
      }).pipe(
        // Encoded again, so that what is stored is the schema's own form.
        Effect.flatMap(Schema.encodeEffect(schema)),
        Effect.map(Record.filter(Predicate.isNotUndefined)),
        Effect.mapError((error) => BizError.at(BizError.fromSchemaError(error), ["extensions"])),
      );
    },
    publishable: (entity, extensions) => {
      const names = HashSet.fromIterable(
        Array.map(
          Array.filter(of(entity), ({ codec }) => !PersonalData.isPersonal(codec)),
          ({ namespace }) => namespace,
        ),
      );
      return Record.filter(extensions, (_, namespace) => HashSet.has(names, namespace));
    },
    checkConditions: (entity, conditions = []) =>
      Effect.forEach(
        conditions,
        ({ extension }, index) =>
          Array.some(
            of(entity),
            ({ namespace, codec }) =>
              namespace === extension.namespace && codec === extension.codec,
          )
            ? Effect.void
            : Effect.fail(
                BizError.invalid(
                  ["extensions", index],
                  "Not an extension registered for this entity",
                ),
              ),
        { concurrency: 1, discard: true },
      ),
  });
};

/**
 * The registry of the extensions given. Two for one kind of entity under one
 * namespace are a defect when the layer is built.
 */
export const layer = (definitions: ReadonlyArray<Any>): Layer.Layer<ExtensionRegistry> =>
  Layer.effect(
    ExtensionRegistry,
    Effect.suspend(() => {
      const names = Array.map(definitions, ({ entity, namespace }) => `${entity} ${namespace}`);
      return Array.dedupe(names).length === names.length
        ? Effect.succeed(registryOf(definitions))
        : Effect.die(`An extension is registered twice: ${names.join(", ")}`);
    }),
  );

/** No extensions: every namespace is refused. */
export const layerEmpty: Layer.Layer<ExtensionRegistry> = layer([]);
