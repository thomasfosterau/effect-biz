/** What `Arrivals` does, over the stores. */

import { bookkeeping } from "./books.js";
import { arrivalKeeping } from "./incoming.js";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import * as Effect from "effect/Effect";

const dependencies = Effect.all(
  {
    books: bookkeeping,
    arriving: arrivalKeeping,
  },
  { concurrency: 1 },
);

const serviceOf = ({
  books,
  arriving,
}: Effect.Success<typeof dependencies>): Arrivals.Implementation => {
  return {
    expect: Effect.fnUntraced(function* ({ companyId, ...input }) {
      return yield* books.change(
        companyId,
        (book) => arriving.expect(book, input),
        (_book, expected) => Effect.succeed(expected),
      );
    }),
    find: Effect.fnUntraced(function* (query, request) {
      return yield* arriving.repository.find(query, request);
    }),
  };
};

/** What `Arrivals` calls. */
export const arrivals = Effect.map(dependencies, serviceOf);
