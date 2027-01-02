/** What `Stock` does, over the stores. */

import { allocator } from "./allocating.js";
import { availabilityReader } from "./availability.js";
import { type Book, bookkeeping, invalid, rowsOf } from "./books.js";
import { arrivalKeeping } from "./incoming.js";
import { promising } from "./promising.js";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import { violation } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as StockLevel from "@thomasfosterau/effect-biz/inventory/StockLevel";
import * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import * as Money from "@thomasfosterau/effect-biz/Money";
import { refuseIf, startOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Record from "effect/Record";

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

  /** Refuses stock to be there from the start of what has moved since. */
  const checkUnmoved = Effect.fnUntraced(function* (
    companyId: Tenancy.CompanyId,
    variantIds: ReadonlyArray<Product.VariantId>,
  ) {
    const { items } = yield* books.moves
      .find(
        {
          eq: { companyId },
          in: {
            variantId: variantIds,
            kind: Array.filter(StockMove.Kind.literals, (kind) => kind !== "opening"),
          },
        },
        { limit: 1 },
      )
      .pipe(Effect.catchTag("ValidationError", Effect.die));
    yield* Effect.forEach(
      items,
      ({ variantId }) =>
        violation("stock-moved", "It has moved already, so its stock is put right instead", {
          variantId,
        }),
      { concurrency: 1, discard: true },
    );
  });

  /** One line of opening stock, as the move that it is. */
  const openingOf = Effect.fnUntraced(function* (
    book: Book,
    on: CalendarDate.CalendarDate,
    line: StockMove.OpeningLine,
    index: number,
  ) {
    const { variantId, quantity, warehouseId, receivedOn = on, lot, unitCost, value } = line;
    const at = (field: string) => ["lines", String(index), field];
    if (receivedOn > on) {
      return yield* invalid(at("receivedOn"), "It came in after the day that the stock is as at");
    }
    const worth =
      value ?? (unitCost === undefined ? undefined : Money.multiply(unitCost, quantity.amount));
    if (worth === undefined) return yield* invalid(at("value"), "Say what it is worth");
    const named = value === undefined ? "unitCost" : "value";
    if (worth.currency !== book.company.baseCurrency) {
      return yield* invalid(at(named), "Stock is worth an amount of the company's base currency");
    }
    const rounded = book.round(worth.amount);
    if (value !== undefined && !BigDecimal.equals(rounded, value.amount)) {
      return yield* invalid(at(named), "It has more decimal places than its currency");
    }
    const { defaults } = yield* book.warehouseOf(warehouseId);

    return {
      variantId,
      quantity,
      from: { _tag: "Outside" as const, outside: "adjustment" as const },
      to: {
        _tag: "Location" as const,
        warehouseId,
        locationId: line.locationId ?? defaults.stock,
      },
      opening: { value: rounded, receivedAt: yield* startOf(book.company, receivedOn) },
      ...Record.getSomes({ lot: Option.fromUndefinedOr(lot) }),
    };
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
    open: Effect.fnUntraced(function* ({ companyId, on, lines }) {
      return yield* books.change(
        companyId,
        Effect.fnUntraced(function* (book) {
          yield* refuseIf(on > book.today, () =>
            violation("opening-to-come", "Stock is opened at a day that has begun"),
          );
          yield* checkUnmoved(
            companyId,
            Array.dedupe(Array.map(lines, ({ variantId }) => variantId)),
          );
          const posting = yield* book.post({
            kind: "opening",
            postedAt: yield* startOf(book.company, on),
            lines: yield* Effect.forEach(lines, (line, index) => openingOf(book, on, line, index), {
              concurrency: 1,
            }),
          });
          yield* afterMoves(book, posting.moves);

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
