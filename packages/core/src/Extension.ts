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
 * host reads a value back, decoded and typed, with the definition's `get`.
 *
 * A definition whose schema holds personal data (`./PersonalData`) is left
 * out of domain events ({@link ExtensionRegistry}'s `publishable`).
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import * as BizError from "./BizError.js";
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

/** A failure to code a value, its paths from the entity's root. */
const failedAt = (namespace: string) =>
  Effect.mapError((error: Schema.SchemaError) =>
    BizError.at(BizError.fromSchemaError(error), ["extensions", namespace]),
  );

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
export const make = <A, I>(options: {
  /** The kind of entity it extends: `"Party"`. */
  readonly entity: string;
  /** Its namespace, the host's own: `"acme.loyalty"`. */
  readonly namespace: string;
  /** The value's schema. */
  readonly schema: Schema.Codec<A, I>;
}): Extension<A> => {
  const codec = Schema.toCodecJson(options.schema);
  const encode = Schema.encodeEffect(codec);
  const decode = Schema.decodeEffect(codec);
  return {
    entity: options.entity,
    namespace: options.namespace,
    codec,
    of: (value) =>
      encode(value).pipe(
        Effect.map((json) => ({ [options.namespace]: json })),
        failedAt(options.namespace),
      ),
    get: ({ extensions }) =>
      Option.match(R.get(extensions, options.namespace), {
        onNone: () => Effect.succeedNone,
        onSome: (json) => decode(json).pipe(Effect.asSome, failedAt(options.namespace)),
      }),
  };
};

/** The extensions the host registered, which a service checks its writes against. */
export class ExtensionRegistry extends Context.Service<
  ExtensionRegistry,
  {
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
  }
>()("@effect-biz/Extension/ExtensionRegistry") {}

const registryOf = (definitions: ReadonlyArray<Any>): ExtensionRegistry["Service"] => {
  const of = (entity: string) => Arr.filter(definitions, (each) => each.entity === entity);
  /** A kind of entity's extensions, each namespace optional. */
  const schemaOf = (entity: string) =>
    Schema.Struct(
      R.fromEntries(
        Arr.map(
          of(entity),
          ({ namespace, codec }) => [namespace, Schema.optionalKey(codec)] as const,
        ),
      ),
    );
  return ExtensionRegistry.of({
    validate: (entity, extensions) => {
      const schema = schemaOf(entity);
      return Schema.decodeEffect(schema)(extensions, {
        errors: "all",
        onExcessProperty: "error",
      }).pipe(
        // Encoded again, so that what is stored is the schema's own form.
        Effect.flatMap(Schema.encodeEffect(schema)),
        Effect.map(R.filter(P.isNotUndefined)),
        Effect.mapError((error) => BizError.at(BizError.fromSchemaError(error), ["extensions"])),
      );
    },
    publishable: (entity, extensions) => {
      const names = HashSet.fromIterable(
        Arr.map(
          Arr.filter(of(entity), ({ codec }) => !PersonalData.isPersonal(codec)),
          ({ namespace }) => namespace,
        ),
      );
      return R.filter(extensions, (_, namespace) => HashSet.has(names, namespace));
    },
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
      const names = Arr.map(definitions, ({ entity, namespace }) => `${entity} ${namespace}`);
      return Arr.dedupe(names).length === names.length
        ? Effect.succeed(registryOf(definitions))
        : Effect.die(`An extension is registered twice: ${names.join(", ")}`);
    }),
  );

/** No extensions: every namespace is refused. */
export const layerEmpty: Layer.Layer<ExtensionRegistry> = layer([]);
