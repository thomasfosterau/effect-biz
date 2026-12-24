/**
 * How the suites run a property: over many generated values with a fixed
 * seed, so a run is repeatable and a failure names a shrunk counterexample.
 */

import * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** An integer arbitrary within bounds. */
export const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/**
 * Text made of `characters`, up to `maxLength` of them: a codec's special
 * characters, which text drawn from all of Unicode would rarely hold.
 */
export const textOf = (
  characters: ReadonlyArray<string>,
  maxLength: number,
): Arbitrary.Arbitrary<string> =>
  Arbitrary.map((parts: ReadonlyArray<string>) => parts.join(""))(
    Arbitrary.array(Arbitrary.schema(Schema.Literals(characters)), { maxLength }),
  );

/**
 * Runs a property over 300 generated values with a fixed seed. Succeeds with
 * `None` when it holds for all of them, else `Some` description of the
 * (shrunk) counterexample.
 */
export const counterexample = <A, E = never, R = never>(
  arbitrary: Arbitrary.Arbitrary<A>,
  property: (value: A) => boolean | Effect.Effect<boolean, E, R>,
): Effect.Effect<Option.Option<string>, never, R> =>
  Effect.map(Arbitrary.checkEffect(arbitrary, property, { runs: 300, seed: 42 }), (failure) =>
    Option.fromNullishOr(Arbitrary.formatCheckFailure(failure)),
  );
