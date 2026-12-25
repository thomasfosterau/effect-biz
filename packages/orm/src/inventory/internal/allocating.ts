/** Sets stock aside for what needs it, and lets it go again, in a book. */

import type { Book, Books } from "./books.js";
import { rowsOf } from "./books.js";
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
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as O from "effect/Order";

type What = Pick<Reservation.Allocation, "locationId" | "lotId">;

const isAt =
  ({ locationId, lotId }: What) =>
  (each: What) =>
    each.locationId === locationId && Eq.equals(each.lotId, lotId);

/** What is set aside, with some more. */
const withMore = (
  allocations: ReadonlyArray<Reservation.Allocation>,
  more: Reservation.Allocation,
): ReadonlyArray<Reservation.Allocation> =>
  Arr.some(allocations, isAt(more))
    ? Arr.map(allocations, (each) =>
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
  const there = Arr.filter(
    yield* book.levels.all,
    (level) => level.warehouseId === warehouseId && Arr.contains(variantIds, level.variantId),
  );
  const locations = yield* book.locationsOf(Arr.map(there, ({ locationId }) => locationId));
  yield* book.lots.take(
    yield* lots.getMany(Arr.dedupe(Arr.flatMap(there, ({ lotId }) => Option.toArray(lotId)))),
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
  return Arr.sort(Arr.getSomes(candidates), strategy.stock);
});

/** Whether two are of the same line, and of the same thing. */
const isSameLine = (
  left: Pick<Reservation.DemandLine, "lineId" | "variantId">,
  right: Pick<Reservation.DemandLine, "lineId" | "variantId">,
) => left.lineId === right.lineId && left.variantId === right.variantId;

/** What allocates in a book. */
export const allocator = ({ strategy, lots, reservations }: Books) => {
  /** Sets what there is aside for those that wait for it, in the order the strategy says. */
  const allocate = Effect.fnUntraced(function* (
    book: Book,
    warehouseId: Location.WarehouseId,
    variantIds: ReadonlyArray<Product.VariantId>,
  ) {
    if (!Arr.isReadonlyArrayNonEmpty(variantIds)) return;
    yield* book.takeOpen(warehouseId, variantIds);
    const waiting = Arr.sort(
      Arr.filter(
        yield* book.reservations.all,
        (each) =>
          each.isShort &&
          each.warehouseId === warehouseId &&
          Arr.contains(variantIds, each.variantId),
      ),
      strategy.demand,
    );
    if (!Arr.isReadonlyArrayNonEmpty(waiting)) return;
    const candidates = yield* candidatesIn(book, strategy, lots, warehouseId, variantIds);
    yield* Effect.forEach(
      waiting,
      Effect.fnUntraced(function* (reservation) {
        const mayHave = Arr.filter(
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
  ) =>
    Effect.forEach(
      Arr.sort(Arr.dedupe(Arr.map(changed, ({ warehouseId }) => warehouseId)), O.String),
      (warehouseId) =>
        allocate(
          book,
          warehouseId,
          Arr.dedupe(
            Arr.map(
              Arr.filter(changed, (each) => each.warehouseId === warehouseId),
              ({ variantId }) => variantId,
            ),
          ),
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
    return Arr.filter(
      yield* book.reservations.all,
      (each) => each.demand === demand && each.documentId === documentId,
    );
  });

  /** Gives up what is set aside for some reservations, and what they still need. */
  const letGo = Effect.fnUntraced(function* (
    book: Book,
    those: ReadonlyArray<Reservation.Reservation>,
  ) {
    const open = Arr.filter(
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
    /** Shares out what has just come to where it may be picked. */
    afterMoves: (book: Book, moves: ReadonlyArray<StockMove.StockMove>) =>
      allocateAll(
        book,
        Arr.flatMap(moves, ({ to, variantId }) =>
          StockRecord.isLocation(to) ? [{ warehouseId: to.warehouseId, variantId }] : [],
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
      const products = yield* book.productsFor(Arr.map(lines, ({ variantId }) => variantId));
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
      const wanted = Arr.map(
        Arr.dedupeWith(inBase, (left, right) => isSameLine(left.line, right.line)),
        ({ line, unit }) => ({
          line,
          unit,
          quantity: BigDecimal.sumAll(
            Arr.map(
              Arr.filter(inBase, (each) => isSameLine(each.line, line)),
              ({ amount }) => amount,
            ),
          ),
        }),
      );
      const there = yield* ofDocument(book, input);
      const over = Arr.filter(
        there,
        (each) => !Arr.some(wanted, ({ line }) => isSameLine(line, each)),
      );
      const released = yield* letGo(book, over);
      const kept = yield* Effect.forEach(
        wanted,
        Effect.fnUntraced(function* ({ line, unit, quantity }) {
          const current = yield* Option.match(
            Arr.findFirst(there, (each) => isSameLine(line, each)),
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
            !Eq.equals(current.lotId, lotId) ||
            !Eq.equals(current.locationId, locationId);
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
     * how much of each pick was set aside there, for the move that takes it.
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
      const total = BigDecimal.sumAll(Arr.map(picks, ({ quantity }) => quantity));
      if (
        BigDecimal.isGreaterThan(total, Reservation.openOf(current)) ||
        current.status === "released"
      ) {
        return yield* violation("more-than-promised", "That is more than is promised", {
          reservationId: id,
        });
      }
      const matched = Arr.reduce(
        picks,
        {
          allocations: current.allocations,
          picks: Arr.empty<Reservation.Allocation & { readonly reserved: BigDecimal.BigDecimal }>(),
        },
        (so, pick) => {
          const reserved = Option.match(Arr.findFirst(so.allocations, isAt(pick)), {
            onNone: () => Decimal.zero,
            onSome: ({ quantity }) => BigDecimal.min(quantity, pick.quantity),
          });
          return {
            allocations: Arr.filter(
              Arr.map(so.allocations, (each) =>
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
        BigDecimal.sumAll(Arr.map(matched.picks, ({ reserved }) => reserved)),
      );
      const allocations = yield* book.giveUp(
        new Reservation.Reservation({ ...fieldsOf(current), allocations: matched.allocations }),
        elsewhere,
      );
      yield* book.promise(current, {
        allocations,
        fulfilled: BigDecimal.sum(current.fulfilled, total),
      });
      return matched.picks;
    }),
  };
};
