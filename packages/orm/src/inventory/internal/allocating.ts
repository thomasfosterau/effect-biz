/** Sets stock aside for what needs it, and lets it go again, in a book. */

import type { Book, Books } from "./books.js";
import { rowsOf } from "./books.js";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import type * as AllocationStrategy from "@thomasfosterau/effect-biz/inventory/AllocationStrategy";
import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import { violation } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import * as Reservation from "@thomasfosterau/effect-biz/inventory/Reservation";
import * as StockLevel from "@thomasfosterau/effect-biz/inventory/StockLevel";
import type * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import { fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as O from "effect/Order";

type What = Pick<Reservation.Allocation, "locationId" | "lotId">;

const isAt =
  ({ locationId, lotId }: What) =>
  (each: What) =>
    each.locationId === locationId && Equal.equals(each.lotId, lotId);

/** What is set aside, with some more. */
const withMore = (
  allocations: ReadonlyArray<Reservation.Allocation>,
  more: Reservation.Allocation,
): ReadonlyArray<Reservation.Allocation> =>
  Array.some(allocations, isAt(more))
    ? Array.map(allocations, (each) =>
        isAt(more)(each)
          ? { ...each, quantity: BigDecimal.sum(each.quantity, more.quantity) }
          : each,
      )
    : [...allocations, more];

/** The stock of a warehouse that may be set aside, what is to go first at the head. */
const candidatesIn = Effect.fnUntraced(function* (
  book: Book,
  strategy: AllocationStrategy.Strategy,
  lots: Books["lots"],
  warehouseId: Location.WarehouseId,
  variantIds: ReadonlyArray<Product.VariantId>,
) {
  yield* book.takeStock(warehouseId, variantIds);
  const there = Array.filter(
    yield* book.levels.all,
    (level) => level.warehouseId === warehouseId && Array.contains(variantIds, level.variantId),
  );
  const locations = yield* book.locationsOf(Array.map(there, ({ locationId }) => locationId));
  yield* book.lots.take(
    yield* lots.getMany(Array.dedupe(Array.flatMap(there, ({ lotId }) => Option.toArray(lotId)))),
  );
  const candidates = yield* Effect.forEach(
    there,
    (level) =>
      Effect.map(
        Option.isSome(level.lotId) ? book.lots.get(level.lotId.value) : Effect.succeedNone,
        (lot) =>
          Option.map(
            Option.filter(
              HashMap.get(locations, level.locationId),
              (location) =>
                location.kind === "internal" &&
                location.isPickable &&
                !Audit.isArchived(location) &&
                !(book.rules.expiredStock === "refuse" && Option.exists(lot, book.isExpired)),
            ),
            (location): AllocationStrategy.Candidate => ({ level, location, lot }),
          ),
      ),
    { concurrency: 1 },
  );

  return Array.sort(Array.getSomes(candidates), strategy.stock);
});

/** Whether two are of the same line, and of the same thing. */
const isSameLine = (
  left: Pick<Reservation.DemandLine, "lineId" | "variantId">,
  right: Pick<Reservation.DemandLine, "lineId" | "variantId">,
) => left.lineId === right.lineId && left.variantId === right.variantId;

/** Whether a reservation is of those that some stock was brought for. */
const isBroughtFor =
  (those: ReadonlyArray<NonNullable<StockMove.Line["bringsFor"]>>) =>
  (each: Reservation.Reservation): boolean =>
    Array.some(
      those,
      ({ demand, documentId, lineId }) =>
        each.demand === demand &&
        each.documentId === documentId &&
        (lineId === undefined || each.lineId === lineId),
    );

/** What allocates in a book. */
export const allocator = ({ strategy, lots, reservations }: Books) => {
  /** Sets what there is aside for those that wait for it, in the order the strategy says. */
  const allocate = Effect.fnUntraced(function* (
    book: Book,
    warehouseId: Location.WarehouseId,
    variantIds: ReadonlyArray<Product.VariantId>,
    isFirst: (waiting: Reservation.Reservation) => boolean = () => false,
  ) {
    if (!Array.isReadonlyArrayNonEmpty(variantIds)) return;
    yield* book.takeOpen(warehouseId, variantIds);
    const waiting = Array.sort(
      Array.filter(
        yield* book.reservations.all,
        (each) =>
          each.isShort &&
          each.warehouseId === warehouseId &&
          Array.contains(variantIds, each.variantId),
      ),
      O.combine(O.mapInput(O.flip(O.Boolean), isFirst), strategy.demand),
    );
    if (!Array.isReadonlyArrayNonEmpty(waiting)) return;
    const candidates = yield* candidatesIn(book, strategy, lots, warehouseId, variantIds);
    yield* Effect.forEach(
      waiting,
      Effect.fnUntraced(function* (reservation) {
        const mayHave = Array.filter(
          candidates,
          ({ level }) =>
            level.variantId === reservation.variantId &&
            Option.match(reservation.lotId, {
              onNone: () => true,
              onSome: (lotId) => Option.contains(level.lotId, lotId),
            }) &&
            Option.match(reservation.locationId, {
              onNone: () => true,
              onSome: (locationId) => level.locationId === locationId,
            }),
        );
        const given = yield* Effect.reduce(
          mayHave,
          () => ({
            missing: Reservation.backorderedOf(reservation),
            allocations: reservation.allocations,
          }),
          Effect.fnUntraced(function* (so, { level: { id, locationId, lotId } }) {
            const level = yield* Effect.orDie(
              Effect.flatMap(book.levels.get(id), Effect.fromOption),
            );
            const quantity = BigDecimal.min(StockLevel.availableOf(level), so.missing);
            if (!BigDecimal.isPositive(quantity)) return so;
            yield* book.shift(level, { reserved: quantity });

            return {
              missing: BigDecimal.subtract(so.missing, quantity),
              allocations: withMore(so.allocations, { locationId, lotId, quantity }),
            };
          }),
        );
        if (given.allocations !== reservation.allocations) {
          yield* book.promise(reservation, { allocations: given.allocations });
        }
      }),
      { concurrency: 1, discard: true },
    );
  });

  /** Shares out in each warehouse what has changed there. */
  const allocateAll = (
    book: Book,
    changed: ReadonlyArray<Pick<Reservation.Reservation, "warehouseId" | "variantId">>,
    isFirst?: (waiting: Reservation.Reservation) => boolean,
  ) =>
    Effect.forEach(
      Array.sort(Array.dedupe(Array.map(changed, ({ warehouseId }) => warehouseId)), O.String),
      (warehouseId) =>
        allocate(
          book,
          warehouseId,
          Array.dedupe(
            Array.map(
              Array.filter(changed, (each) => each.warehouseId === warehouseId),
              ({ variantId }) => variantId,
            ),
          ),
          isFirst,
        ),
      { concurrency: 1, discard: true },
    );

  /** Every reservation of a document, whatever became of it, in hand. */
  const ofDocument = Effect.fnUntraced(function* (
    book: Book,
    { demand, documentId }: Pick<Reservation.RequestInput, "demand" | "documentId">,
  ) {
    yield* book.reservations.take(
      yield* rowsOf((page) =>
        reservations.find({ eq: { companyId: book.company.id, demand, documentId } }, page),
      ),
    );

    return Array.filter(
      yield* book.reservations.all,
      (each) => each.demand === demand && each.documentId === documentId,
    );
  });

  /** Gives up what is set aside for some reservations, and what they still need. */
  const letGo = Effect.fnUntraced(function* (
    book: Book,
    those: ReadonlyArray<Reservation.Reservation>,
  ) {
    const open = Array.filter(
      those,
      ({ status }) => status === "active" || status === "partially-fulfilled",
    );
    return yield* Effect.forEach(
      open,
      Effect.fnUntraced(function* (each) {
        const allocations = yield* book.giveUp(each, Reservation.reservedOf(each));
        return yield* book.promise(each, { allocations, isReleased: true });
      }),
      { concurrency: 1 },
    );
  });

  return {
    allocate,
    allocateAll,
    ofDocument,
    /** Shares out what has just come to where it may be picked, first to whom it was brought for. */
    afterMoves: (
      book: Book,
      moves: ReadonlyArray<StockMove.StockMove>,
      lines: ReadonlyArray<Pick<StockMove.Line, "bringsFor">> = [],
    ) =>
      allocateAll(
        book,
        Array.flatMap(moves, ({ to, variantId }) =>
          StockRecord.isLocation(to) ? [{ warehouseId: to.warehouseId, variantId }] : [],
        ),
        isBroughtFor(
          Array.flatMap(lines, ({ bringsFor }) =>
            Option.toArray(Option.fromUndefinedOr(bringsFor)),
          ),
        ),
      ),
    /** Gives up what a document needed, and shares it out among the rest. */
    release: Effect.fnUntraced(function* (book: Book, input: Reservation.ReleaseInput) {
      const released = yield* letGo(book, yield* ofDocument(book, input));
      yield* allocateAll(book, released);

      return released;
    }),
    /** Makes what a document needs so, and sets aside for it what there is. */
    request: Effect.fnUntraced(function* (book: Book, input: Reservation.RequestInput) {
      const { demand, documentId, priority = 0, recipient, shipsComplete = false, lines } = input;
      const products = yield* book.productsFor(Array.map(lines, ({ variantId }) => variantId));
      const inBase = yield* Effect.forEach(
        lines,
        (line) =>
          Effect.map(
            Effect.flatMap(
              Effect.orDie(Effect.fromOption(HashMap.get(products, line.variantId))),
              (product) =>
                Effect.map(book.inBase(product, line.quantity), ({ amount, unit }) => ({
                  amount,
                  unit,
                })),
            ),
            (base) => ({ line, ...base }),
          ),
        { concurrency: 1 },
      );
      const wanted = Array.map(
        Array.dedupeWith(inBase, (left, right) => isSameLine(left.line, right.line)),
        ({ line, unit }) => ({
          line,
          unit,
          quantity: BigDecimal.sumAll(
            Array.map(
              Array.filter(inBase, (each) => isSameLine(each.line, line)),
              ({ amount }) => amount,
            ),
          ),
        }),
      );
      const there = yield* ofDocument(book, input);
      const over = Array.filter(
        there,
        (each) => !Array.some(wanted, ({ line }) => isSameLine(line, each)),
      );
      const released = yield* letGo(book, over);
      const kept = yield* Effect.forEach(
        wanted,
        Effect.fnUntraced(function* ({ line, unit, quantity }) {
          const current = yield* Option.match(
            Array.findFirst(there, (each) => isSameLine(line, each)),
            {
              onNone: Effect.fnUntraced(function* () {
                return new Reservation.Reservation({
                  id: yield* book.generate(Reservation.ReservationId),
                  companyId: book.company.id,
                  warehouseId: line.warehouseId,
                  variantId: line.variantId,
                  demand,
                  documentId,
                  lineId: line.lineId,
                  lotId: Option.none(),
                  locationId: Option.none(),
                  requestedOn: Option.none(),
                  priority,
                  recipient: Option.none(),
                  shipsComplete,
                  unit,
                  quantity: Decimal.zero,
                  fulfilled: Decimal.zero,
                  allocations: [],
                  isShort: false,
                  status: "released",
                  audit: yield* Audit.created,
                });
              }),
              onSome: Effect.succeed,
            },
          );
          const lotId = Option.fromUndefinedOr(line.lotId);
          const locationId = Option.fromUndefinedOr(line.locationId);
          const isElsewhere =
            current.warehouseId !== line.warehouseId ||
            !Equal.equals(current.lotId, lotId) ||
            !Equal.equals(current.locationId, locationId);
          const open = BigDecimal.max(
            BigDecimal.subtract(quantity, current.fulfilled),
            Decimal.zero,
          );
          const reserved = Reservation.reservedOf(current);
          const excess = isElsewhere
            ? reserved
            : BigDecimal.max(BigDecimal.subtract(reserved, open), Decimal.zero);
          return yield* book.promise(current, {
            allocations: yield* book.giveUp(current, excess),
            warehouseId: line.warehouseId,
            lotId,
            locationId,
            requestedOn: Option.fromUndefinedOr(line.requestedOn),
            priority,
            recipient: Option.fromUndefinedOr(recipient),
            shipsComplete,
            dimensions: DimensionSet.optional(line.dimensions),
            quantity,
          });
        }),
        { concurrency: 1 },
      );
      // What was given up may be in a warehouse that the lines have left.
      yield* allocateAll(book, [...there, ...released, ...kept]);
      return yield* ofDocument(book, input);
    }),
    /**
     * Lets some of what is promised leave, from where it is picked. It gives
     * how much of each pick was set aside there, and the dimensions of what it
     * was promised to, for the move that takes it.
     */
    fulfil: Effect.fnUntraced(function* (
      book: Book,
      id: Reservation.ReservationId,
      picks: ReadonlyArray<Reservation.Allocation>,
    ) {
      yield* Effect.when(
        Effect.flatMap(reservations.getMany([id]), book.reservations.take),
        Effect.map(book.reservations.get(id), Option.isNone),
      );
      const current = yield* Effect.fromOption(yield* book.reservations.get(id), () =>
        violation("unknown-reservation", "There is no such reservation", { reservationId: id }),
      );
      const total = BigDecimal.sumAll(Array.map(picks, ({ quantity }) => quantity));
      if (
        BigDecimal.isGreaterThan(total, Reservation.openOf(current)) ||
        current.status === "released"
      ) {
        return yield* violation("more-than-promised", "That is more than is promised", {
          reservationId: id,
        });
      }
      const matched = Array.reduce(
        picks,
        {
          allocations: current.allocations,
          picks: Array.empty<
            Reservation.Allocation & { readonly reserved: BigDecimal.BigDecimal }
          >(),
        },
        (so, pick) => {
          const reserved = Option.match(Array.findFirst(so.allocations, isAt(pick)), {
            onNone: () => Decimal.zero,
            onSome: ({ quantity }) => BigDecimal.min(quantity, pick.quantity),
          });
          return {
            allocations: Array.filter(
              Array.map(so.allocations, (each) =>
                isAt(pick)(each)
                  ? { ...each, quantity: BigDecimal.subtract(each.quantity, reserved) }
                  : each,
              ),
              ({ quantity }) => BigDecimal.isPositive(quantity),
            ),
            picks: [...so.picks, { ...pick, reserved }],
          };
        },
      );
      // What was picked elsewhere stands in for what was set aside.
      const elsewhere = BigDecimal.subtract(
        total,
        BigDecimal.sumAll(Array.map(matched.picks, ({ reserved }) => reserved)),
      );
      const allocations = yield* book.giveUp(
        new Reservation.Reservation({ ...fieldsOf(current), allocations: matched.allocations }),
        elsewhere,
      );
      yield* book.promise(current, {
        allocations,
        fulfilled: BigDecimal.sum(current.fulfilled, total),
      });

      return Array.map(matched.picks, (pick) => ({ ...pick, dimensions: current.dimensions }));
    }),
  };
};
