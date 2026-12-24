import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/** Every item of a paged read, however many pages it takes. */
export const everyPage = <A, E, R>(
  read: (request: Page.Request) => Effect.Effect<Page.Page<A>, E, R>,
  request: Page.Request = {},
): Effect.Effect<ReadonlyArray<A>, E, R> =>
  Effect.flatMap(read(request), ({ items, nextCursor }) =>
    Option.match(nextCursor, {
      onNone: () => Effect.succeed(items),
      onSome: (cursor) => Effect.map(everyPage(read, { cursor }), Arr.prependAll(items)),
    }),
  );
