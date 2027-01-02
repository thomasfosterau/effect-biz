/**
 * What the repositories of core's own entities share.
 *
 * @internal
 */

import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Page from "@thomasfosterau/effect-biz/Page";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

const FromBigInt = Schema.BigInt.pipe(
  Schema.decodeTo(
    Schema.Int,
    SchemaTransformation.transform({ decode: (value) => Number(value), encode: BigInt }),
  ),
);

/**
 * An integer column: a Postgres client reads a `bigint` one as a `BigInt` or,
 * by its settings, as text. One past 2^53 is not a safe integer, and does not
 * decode.
 */
export const Integer = Schema.Union([
  Schema.Int,
  Schema.FiniteFromString.check(Schema.isInt()),
  FromBigInt,
]);

/** An integer, as {@link Integer} decodes it. */
export type Integer = typeof Integer.Type;

/** Every item of a query, page after page. */
export const everyPage = <A, R>(
  find: (
    request: Page.Request,
  ) => Effect.Effect<Page.Page<A>, BizError.ValidationError | BizError.Unavailable, R>,
): Effect.Effect<ReadonlyArray<A>, BizError.Unavailable, R> => {
  const from = (
    before: ReadonlyArray<A>,
    request: Page.Request,
  ): Effect.Effect<ReadonlyArray<A>, BizError.Unavailable, R> =>
    Effect.flatMap(
      // The query is this module's own, so it is always valid.
      Effect.catchTag(find(request), "ValidationError", Effect.die),
      (page) => {
        const items = Array.appendAll(before, page.items);
        return Option.match(page.nextCursor, {
          onNone: () => Effect.succeed(items),
          onSome: (cursor) => from(items, { limit: Page.maxLimit, cursor }),
        });
      },
    );
  return from([], { limit: Page.maxLimit });
};
