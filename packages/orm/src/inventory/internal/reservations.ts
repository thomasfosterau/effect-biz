/** What `Reservations` does, over the stores. */

import { allocator } from "./allocating.js";
import { type Book, bookkeeping } from "./books.js";
import * as Reservation from "@thomasfosterau/effect-biz/inventory/Reservation";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as Effect from "effect/Effect";

const dependencies = Effect.all(
  {
    books: bookkeeping,
  },
  { concurrency: 1 },
);

/** Reservations as they are once written. */
const latest = (book: Book, reserved: ReadonlyArray<Reservation.Reservation>) =>
  book.reservations.latest(reserved);

const serviceOf = ({ books }: Effect.Success<typeof dependencies>): Reservations.Implementation => {
  const allocating = allocator(books);

  return {
    request: Effect.fnUntraced(function* (input) {
      return yield* books.change(
        input.companyId,
        (book) => allocating.request(book, input),
        latest,
      );
    }),
    release: Effect.fnUntraced(function* (input) {
      return yield* books.change(
        input.companyId,
        (book) => allocating.release(book, input),
        latest,
      );
    }),
    allocate: Effect.fnUntraced(function* ({ companyId, warehouseId, variantIds }) {
      yield* books.change(
        companyId,
        (book) => allocating.allocate(book, warehouseId, variantIds),
        () => Effect.void,
      );
    }),
    get: Effect.fnUntraced(function* (id) {
      return yield* books.reservations.get(id);
    }),
    find: Effect.fnUntraced(function* (query, request) {
      return yield* books.reservations.find(query, request);
    }),
  };
};

/** What `Reservations` calls. */
export const reservations = Effect.map(dependencies, serviceOf);
