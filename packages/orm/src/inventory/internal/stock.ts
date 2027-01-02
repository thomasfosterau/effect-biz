/** What `Stock` does, over the stores. */

import { allocator } from "./allocating.js";
import { availabilityReader } from "./availability.js";
import { bookkeeping, rowsOf } from "./books.js";
import { arrivalKeeping } from "./incoming.js";
import { promising } from "./promising.js";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import { violation } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as StockLevel from "@thomasfosterau/effect-biz/inventory/StockLevel";
import * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";

const dependencies = Effect.all(
  {
    books: bookkeeping,
    availability: availabilityReader,
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    arriving: arrivalKeeping,
  },
  { concurrency: 1 },
);

/** What moves say of the places in a warehouse: more where they go, less where they were. */
const heldBy = (move: StockMove.StockMove): ReadonlyArray<StockLevel.Held> => {
  const { variantId, lotId, quantity } = move;
  const at = (place: StockRecord.Place, onHand: BigDecimal.BigDecimal) =>
    StockRecord.isLocation(place)
      ? [
          {
            variantId,
            lotId,
            warehouseId: place.warehouseId,
            locationId: place.locationId,
            onHand,
          },
        ]
      : [];
  return [...at(move.to, quantity.amount), ...at(move.from, BigDecimal.negate(quantity.amount))];
};

const keyOfHeld = ({ variantId, locationId, lotId }: StockLevel.Held) =>
  [variantId, locationId, Option.getOrElse(lotId, () => "")].join("/");

/** Adds up what moves come to in each place, leaving out where that is nothing. */
const addUp = (moves: ReadonlyArray<StockMove.StockMove>): ReadonlyArray<StockLevel.Held> =>
  Array.filter(
    Array.fromIterable(
      HashMap.values(
        Array.reduce(
          Array.flatMap(moves, heldBy),
          HashMap.empty<string, StockLevel.Held>(),
          (all, held) =>
            HashMap.modifyAt(all, keyOfHeld(held), (before) =>
              Option.some({
                ...held,
                onHand: BigDecimal.sum(
                  held.onHand,
                  Option.match(before, {
                    onNone: () => Decimal.zero,
                    onSome: ({ onHand }) => onHand,
                  }),
                ),
              }),
            ),
        ),
      ),
    ),
    ({ onHand }) => !BigDecimal.isZero(onHand),
  );

const serviceOf = ({
  books,
  availability,
  unitOfWork,
  arriving,
}: Effect.Success<typeof dependencies>): Stock.Implementation => {
  const allocating = allocator(books);
  const { afterMoves, allocateAll } = allocating;
  const { settle } = promising(allocating, arriving);

  /** What a move that is taken back was worth, for one of it, when it left. */
  const costsOf = Effect.fnUntraced(function* (moves: ReadonlyArray<StockMove.StockMove>) {
    const entries = yield* rowsOf((page) =>
      books.entries.find({ eq: { kind: "out" }, moveIds: Array.map(moves, ({ id }) => id) }, page),
    );

    return HashMap.fromIterable(
      Array.flatMap(entries, ({ moveId, unitCost }) =>
        Option.toArray(Option.map(moveId, (id) => [id, unitCost.amount] as const)),
      ),
    );
  });

  return {
    post: Effect.fnUntraced(function* ({ companyId, ...input }) {
      return yield* books.change(
        companyId,
        Effect.fnUntraced(function* (book) {
          const { lines, arrived } = yield* settle(book, input);
          const posting = yield* book.post({ ...input, lines });
          yield* arriving.arrive(arrived);
          // What was promised and then taken from elsewhere is there for others.
          yield* allocateAll(
            book,
            Array.flatMap(input.lines, ({ from, reservationId, variantId }) =>
              reservationId !== undefined && StockRecord.isLocation(from)
                ? [{ warehouseId: from.warehouseId, variantId }]
                : [],
            ),
          );
          yield* afterMoves(book, posting.moves, input.lines);

          return posting;
        }),
        (_book, posting) => Effect.succeed(posting),
      );
    }),
    reverse: Effect.fnUntraced(function* ({ postingId, reason }) {
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const moves = yield* rowsOf((page) =>
            books.moves.find({ eq: { postingId }, sort: [{ field: "id" }] }, page),
          );
          if (!Array.isReadonlyArrayNonEmpty(moves)) {
            return yield* violation("unknown-posting", "There is no such posting", { postingId });
          }
          const { companyId, kind, source } = Array.headNonEmpty(moves);
          if (Option.exists(source, (each) => Array.contains(StockMove.documents, each.kind))) {
            return yield* violation(
              "posted-by-document",
              "A document posted it: put it right with another, such as an adjustment",
              { postingId },
            );
          }
          const { items: before } = yield* books.moves
            .find({ reversesIds: Array.map(moves, ({ id }) => id) }, { limit: 1 })
            .pipe(Effect.catchTag("ValidationError", Effect.die));
          if (Array.isReadonlyArrayNonEmpty(before)) {
            return yield* violation("already-reversed", "It was taken back already", { postingId });
          }
          const costs = yield* costsOf(moves);
          return yield* Effect.gen(function* () {
            const book = yield* books.open(companyId);
            const posting = yield* book.post({
              kind,
              ...(Option.isSome(source) && { source: source.value }),
              ...(reason !== undefined && { reason }),
              lines: Array.map(Array.reverse(moves), (move) => {
                const cost = HashMap.get(costs, move.id);
                return {
                  kind: move.kind,
                  variantId: move.variantId,
                  quantity: move.quantity,
                  from: move.to,
                  to: move.from,
                  reversesId: move.id,
                  ...(Option.isSome(move.lotId) && { lotId: move.lotId.value }),
                  ...(Option.isSome(move.dimensions) && { dimensions: move.dimensions.value }),
                  ...(Option.isSome(cost) && { baseCost: cost.value }),
                };
              }),
            });
            yield* afterMoves(book, posting.moves);
            yield* book.commit();

            return posting;
          }).pipe(Tenancy.withCompany(companyId));
        }),
      );
    }),
    moves: Effect.fnUntraced(function* (query, request) {
      return yield* books.moves.find(query, request);
    }),
    levels: Effect.fnUntraced(function* (query, request) {
      return yield* books.levels.find(query, request);
    }),
    availability: Effect.fnUntraced(function* (input) {
      return yield* availability(input);
    }),
    asOf: Effect.fnUntraced(function* (input) {
      const at = input.at ?? (yield* DateTime.now);
      const moves = yield* rowsOf((page) =>
        books.moves.find(
          {
            eq: { companyId: input.companyId },
            in: { variantId: input.variantIds },
            range: { postedAt: { lte: at } },
          },
          page,
        ),
      );

      return addUp(moves);
    }),
  };
};

/** What `Stock` calls. */
export const stock = Effect.map(dependencies, serviceOf);
