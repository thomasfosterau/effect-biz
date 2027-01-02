import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type { Page } from "./Page.js";
import type { PaymentsError } from "./PaymentsError.js";

/**
 * Every item of a capability's `list`, a page at a time: each page is asked
 * for with the same params and the cursor of the page before it, and only
 * once the items before it have been taken.
 */
export const streamPages = <P extends { readonly startingAfter?: string }, A, R>(
  list: (params: P) => Effect.Effect<Page<A>, PaymentsError, R>,
  params: P,
): Stream.Stream<A, PaymentsError, R> =>
  Stream.paginate(params, (current) =>
    Effect.map(
      list(current),
      ({ data, hasMore, nextCursor }) =>
        [
          data,
          Option.map(
            Option.filter(nextCursor, () => hasMore),
            (startingAfter) => ({ ...current, startingAfter }),
          ),
        ] as const,
    ),
  );
