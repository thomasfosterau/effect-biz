/**
 * Business and tax identifiers under named schemes (`"AU.ABN"`,
 * `"NZ.NZBN"`), and the port that validates them.
 *
 * An entity stores an {@link Identifier}: the scheme and the value. What a
 * scheme accepts is a locale package's to say, as a {@link Scheme}, and
 * {@link IdentifierSchemes} is the registry a service parses identifiers
 * through. A scheme the registry does not know takes any non-blank value, so
 * no locale package is needed. `./Localisation` builds the registry's layer.
 *
 * See {@link IdentifierSchemes} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as BizError from "./BizError.js";
import * as PersonalData from "./PersonalData.js";

/** An identifier and the scheme it belongs to. */
export class Identifier extends Schema.Class<Identifier, { readonly brand: unique symbol }>(
  "@effect-biz/Identifier/Identifier",
)({
  /** The scheme, namespaced by country or region, in upper case: `"AU.ABN"`. */
  scheme: Schema.NonEmptyString,
  /** The value under that scheme. Personal data: a person's tax number is one. */
  value: Schema.NonEmptyString.pipe(PersonalData.annotate("identity")),
}) {}

/** What a locale package says of one identifier scheme. */
export interface Scheme {
  /** The scheme's name: `"AU.ABN"`. */
  readonly scheme: string;
  /** The value in its stored form: spaces and punctuation dropped, letters in one case. */
  readonly normalise: (value: string) => string;
  /** Whether a normalised value is valid: its length, its alphabet, its check digit. */
  readonly validate: (normalised: string) => boolean;
}

/**
 * The registry of identifier schemes a service parses identifiers through.
 *
 * @example
 * ```ts
 * import { Effect, Result } from "effect";
 * import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
 *
 * const schemes = Identifier.makeSchemes([
 *   {
 *     scheme: "XX.TAX",
 *     normalise: (value) => value.replaceAll(" ", ""),
 *     validate: (value) => /^\d{6}$/.test(value),
 *   },
 * ]);
 *
 * const program = Effect.gen(function* () {
 *   const { parse } = yield* Identifier.IdentifierSchemes;
 *   const good = parse(new Identifier.Identifier({ scheme: "XX.TAX", value: "123 456" }));
 *   const bad = parse(new Identifier.Identifier({ scheme: "XX.TAX", value: "123" }));
 *   return [Result.getOrThrow(good).value, Result.isFailure(bad)];
 * });
 *
 * const result = Effect.runSync(
 *   program.pipe(Effect.provideService(Identifier.IdentifierSchemes, schemes)),
 * );
 * console.log(result); // ["123456", true]
 * ```
 */
export class IdentifierSchemes extends Context.Service<
  IdentifierSchemes,
  {
    /**
     * The identifier with its value normalised by its scheme, or a
     * `ValidationError` naming the scheme but never the value.
     */
    readonly parse: (identifier: Identifier) => Result.Result<Identifier, BizError.ValidationError>;
  }
>()("@effect-biz/Identifier/IdentifierSchemes") {}

/** A scheme no locale package describes: any value that is not blank. */
const permissive = (scheme: string): Scheme => ({
  scheme,
  normalise: String.trim,
  validate: String.isNonEmpty,
});

/** A registry of the schemes given; of two with one name, the last wins. */
export const makeSchemes = (schemes: ReadonlyArray<Scheme>): IdentifierSchemes["Service"] => {
  const known = HashMap.fromIterable(
    Array.map(schemes, (scheme): readonly [string, Scheme] => [scheme.scheme, scheme]),
  );
  return IdentifierSchemes.of({
    parse: ({ scheme, value }) => {
      const rule = Option.getOrElse(HashMap.get(known, scheme), () => permissive(scheme));
      const normalised = rule.normalise(value);
      return String.isNonEmpty(normalised) && rule.validate(normalised)
        ? Result.succeed(new Identifier({ scheme, value: normalised }))
        : Result.fail(BizError.invalid(["value"], `Not a valid ${scheme}`));
    },
  });
};

/**
 * Every identifier normalised by its scheme. The first its scheme refuses is
 * a `ValidationError` at `path`, its index and `value`.
 */
export const parseAll: (
  identifiers: ReadonlyArray<Identifier>,
  path: ReadonlyArray<string | number>,
) => Effect.Effect<ReadonlyArray<Identifier>, BizError.ValidationError, IdentifierSchemes> =
  Effect.fnUntraced(function* (identifiers, path) {
    const { parse } = yield* IdentifierSchemes;
    return yield* Effect.forEach(
      identifiers,
      (identifier, index) =>
        Effect.mapError(Effect.fromResult(parse(identifier)), (error) =>
          BizError.at(error, [...path, index]),
        ),
      { concurrency: 1 },
    );
  });
