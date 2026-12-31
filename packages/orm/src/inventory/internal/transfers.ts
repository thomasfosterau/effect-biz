/** What `Transfers` does, over the stores. */

import { allocator } from "./allocating.js";
import { type Book, type Line, rowsOf } from "./books.js";
import { filing, placeIn, placeOutside } from "./filing.js";
import { arrivalKeeping } from "./incoming.js";
import { InventoryStores } from "./stores.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import { violation } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import * as StockTransfer from "@thomasfosterau/effect-biz/inventory/StockTransfer";
import * as StockTransferEvent from "@thomasfosterau/effect-biz/inventory/StockTransferEvent";
import * as Transfers from "@thomasfosterau/effect-biz/inventory/Transfers";
import {
  fieldsOf,
  happened,
  refuseIf,
  type Decided,
  type Happened,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const dependencies = Effect.all(
  {
    filing,
    arriving: arrivalKeeping,
    repository: InventoryStores.from("transfers"),
  },
  { concurrency: 1 },
);

type Transferred = StockTransfer.StockTransfer;

const demandOf = ({ id }: Transferred) => ({ demand: "transfer", documentId: id }) as const;

const sourceOf = ({ id }: Transferred): StockRecord.Source => ({
  kind: StockTransfer.ENTITY,
  id,
});

/** A transfer with some changes, and what happened to it. */
const changed = (
  transfer: Transferred,
  change: Partial<Omit<Transferred, "id" | "companyId" | "audit">>,
  eventOf: (next: Transferred) => Happened,
): Decided<Transferred> => {
  const next = new StockTransfer.StockTransfer({ ...fieldsOf(transfer), ...change });
  return { next, events: [eventOf(next)] };
};

/** Where a transfer is, by what is left of its lines. */
const statusOf = (lines: ReadonlyArray<StockTransfer.TransferLine>): StockTransfer.Status =>
  Array.every(
    lines,
    (line) =>
      Array.isReadonlyArrayEmpty(line.inTransit) && BigDecimal.isZero(StockTransfer.openOf(line)),
  )
    ? "received"
    : "in-transit";

/** What arrived and what is lost of one lot of a line. */
interface Arrived {
  readonly line: StockTransfer.TransferLine;
  readonly lotId: StockTransfer.InTransit["lotId"];
  readonly received: BigDecimal.BigDecimal;
  readonly missing: BigDecimal.BigDecimal;
  readonly locationId: Option.Option<StockRecord.Inside["locationId"]>;
}

/** Takes from what is in transit of a line what arrived and what is lost, in the order it went. */
const takeFrom = Effect.fnUntraced(function* (
  transfer: Transferred,
  input: NonNullable<StockTransfer.ReceiveInput["lines"]>[number],
) {
  const { lineId, lotId, received = Decimal.zero, missing = Decimal.zero, locationId } = input;
  const line = yield* Effect.fromOption(
    Array.findFirst(transfer.lines, (each) => each.id === lineId),
    () => new BizError.NotFound({ entity: "StockTransferLine", id: lineId }),
  );
  const those = Array.filter(
    line.inTransit,
    (each) => lotId === undefined || Option.contains(each.lotId, lotId),
  );
  const taken = Array.reduce(
    those,
    { received, missing, parts: Array.empty<Arrived>() },
    (left, each) => {
      const here = BigDecimal.min(each.quantity, left.received);
      const lost = BigDecimal.min(BigDecimal.subtract(each.quantity, here), left.missing);
      return {
        received: BigDecimal.subtract(left.received, here),
        missing: BigDecimal.subtract(left.missing, lost),
        parts: [
          ...left.parts,
          {
            line,
            lotId: each.lotId,
            received: here,
            missing: lost,
            locationId: Option.fromUndefinedOr(locationId),
          },
        ],
      };
    },
  );
  yield* refuseIf(!BigDecimal.isZero(BigDecimal.sum(taken.received, taken.missing)), () =>
    violation("more-than-in-transit", "That is more than is in transit", { lineId }),
  );

  return taken.parts;
});

/** A line once some of what is in transit of it arrived or is lost. */
const receivedLine = (line: StockTransfer.TransferLine, arrived: ReadonlyArray<Arrived>) => {
  const of = Array.filter(arrived, (each) => each.line.id === line.id);
  const sum = (field: "received" | "missing", those: ReadonlyArray<Arrived> = of) =>
    BigDecimal.sumAll(Array.map(those, (each) => each[field]));
  return {
    ...line,
    received: BigDecimal.sum(line.received, sum("received")),
    missing: BigDecimal.sum(line.missing, sum("missing")),
    inTransit: Array.flatMap(line.inTransit, (each) => {
      const those = Array.filter(
        of,
        ({ lotId }) => Option.getOrElse(lotId, () => "") === Option.getOrElse(each.lotId, () => ""),
      );
      const quantity = BigDecimal.subtract(
        each.quantity,
        BigDecimal.sum(sum("received", those), sum("missing", those)),
      );
      return BigDecimal.isPositive(quantity) ? [{ ...each, quantity }] : [];
    }),
  };
};

const isSameLot = (left: StockTransfer.InTransit, right: StockTransfer.InTransit) =>
  Option.getOrElse(left.lotId, () => "") === Option.getOrElse(right.lotId, () => "");

/** What is in transit with some more, that of one lot together. */
const withMore = (
  inTransit: ReadonlyArray<StockTransfer.InTransit>,
  more: ReadonlyArray<StockTransfer.InTransit>,
) => {
  const all = [...inTransit, ...more];
  return Array.map(Array.dedupeWith(all, isSameLot), (each) => ({
    ...each,
    quantity: BigDecimal.sumAll(
      Array.map(
        Array.filter(all, (other) => isSameLot(each, other)),
        ({ quantity }) => quantity,
      ),
    ),
  }));
};

const serviceOf = ({
  filing: { books, of },
  arriving,
  repository,
}: Effect.Success<typeof dependencies>): Transfers.Implementation => {
  const { create, change } = of(StockTransfer.ENTITY, StockTransfer.documentType, repository);
  const allocating = allocator(books);

  const linesFor = Effect.fnUntraced(function* (
    book: Book,
    inputs: ReadonlyArray<StockTransfer.LineInput>,
  ) {
    return yield* Effect.forEach(
      inputs,
      Effect.fnUntraced(function* ({ variantId, quantity }) {
        const { amount, unit } = yield* book.inBase(yield* book.productOf(variantId), quantity);

        return {
          id: yield* book.generate(StockRecord.LineId),
          variantId,
          unit,
          quantity: amount,
          shipped: Decimal.zero,
          received: Decimal.zero,
          missing: Decimal.zero,
          inTransit: [],
        } satisfies StockTransfer.TransferLine;
      }),
      { concurrency: 1 },
    );
  });

  /** Says what of a transfer is on its way to the other warehouse. */
  const expect = (book: Book, transfer: Transferred) =>
    arriving.expect(book, {
      supply: "transfer",
      documentId: transfer.id,
      lines: Array.map(
        Array.filter(transfer.lines, ({ shipped }) => BigDecimal.isPositive(shipped)),
        ({ id, variantId, shipped, unit }) => ({
          lineId: id,
          variantId,
          warehouseId: transfer.toWarehouseId,
          quantity: new Quantity.Quantity({ amount: shipped, unit }),
          ...(Option.isSome(transfer.expectedOn) && { expectedOn: transfer.expectedOn.value }),
        }),
      ),
    });

  const ship = Effect.fnUntraced(function* (book: Book, transfer: Transferred) {
    const reservations = Array.filter(
      yield* allocating.ofDocument(book, demandOf(transfer)),
      ({ allocations }) => Array.isReadonlyArrayNonEmpty(allocations),
    );
    yield* refuseIf(!Array.isReadonlyArrayNonEmpty(reservations), () =>
      violation("nothing-reserved", "Nothing is set aside for it", { transferId: transfer.id }),
    );
    const { defaults } = yield* book.warehouseOf(transfer.toWarehouseId);
    const went = yield* Effect.forEach(
      reservations,
      Effect.fnUntraced(function* ({ id, lineId, allocations }) {
        return { lineId, picks: yield* allocating.fulfil(book, id, allocations) };
      }),
      { concurrency: 1 },
    );
    const picksOf = (lineId: string) =>
      Array.flatMap(went, (each) => (each.lineId === lineId ? each.picks : []));
    const leaving = Array.flatMap(transfer.lines, (line) =>
      Array.map(picksOf(line.id), ({ locationId, lotId, quantity, reserved }): Line => ({
        variantId: line.variantId,
        quantity: new Quantity.Quantity({ amount: quantity, unit: line.unit }),
        from: placeIn(transfer.fromWarehouseId, locationId),
        to: placeIn(transfer.toWarehouseId, defaults.transit),
        reserved,
        sourceLineId: line.id,
        ...(Option.isSome(lotId) && { lotId: lotId.value }),
      })),
    );
    yield* book.post({ kind: "transfer", source: sourceOf(transfer), lines: leaving });
    const goneOf = (lineId: string) =>
      BigDecimal.sumAll(Array.map(picksOf(lineId), ({ quantity }) => quantity));
    const decided = changed(
      transfer,
      {
        status: "in-transit",
        lines: Array.map(transfer.lines, (line) => ({
          ...line,
          shipped: BigDecimal.sum(line.shipped, goneOf(line.id)),
          inTransit: withMore(
            line.inTransit,
            Array.map(picksOf(line.id), ({ lotId, quantity }) => ({ lotId, quantity })),
          ),
        })),
      },
      (next) =>
        happened(StockTransferEvent.Shipped, {
          ...StockTransferEvent.payloadOf(next),
          lines: Array.filter(
            Array.map(next.lines, ({ id, variantId }) => ({
              lineId: id,
              variantId,
              quantity: goneOf(id),
            })),
            ({ quantity }) => BigDecimal.isPositive(quantity),
          ),
        }),
    );
    yield* expect(book, decided.next);

    return decided;
  });

  const receive = Effect.fnUntraced(function* (
    book: Book,
    transfer: Transferred,
    input: StockTransfer.ReceiveInput,
  ) {
    const lines =
      input.lines ??
      Array.flatMap(transfer.lines, ({ id, inTransit }) =>
        Array.isReadonlyArrayNonEmpty(inTransit)
          ? [
              {
                lineId: id,
                received: BigDecimal.sumAll(Array.map(inTransit, (each) => each.quantity)),
              },
            ]
          : [],
      );
    const arrived = Array.flatten(
      yield* Effect.forEach(lines, (line) => takeFrom(transfer, line), { concurrency: 1 }),
    );
    const { defaults } = yield* book.warehouseOf(transfer.toWarehouseId);
    const from = placeIn(transfer.toWarehouseId, defaults.transit);
    const moving = Array.flatMap(arrived, ({ line, lotId, received, missing, locationId }) => {
      const what = {
        variantId: line.variantId,
        from,
        sourceLineId: line.id,
        ...(Option.isSome(lotId) && { lotId: lotId.value }),
      };
      const some = (
        amount: BigDecimal.BigDecimal,
        kind: "transfer" | "adjustment",
        to: StockRecord.Place,
      ): ReadonlyArray<Line> =>
        BigDecimal.isPositive(amount)
          ? [{ ...what, kind, to, quantity: new Quantity.Quantity({ amount, unit: line.unit }) }]
          : [];
      return [
        ...some(
          received,
          "transfer",
          placeIn(
            transfer.toWarehouseId,
            Option.getOrElse(locationId, () => defaults.stock),
          ),
        ),
        ...some(missing, "adjustment", placeOutside("adjustment")),
      ];
    });
    const isLost = Array.some(arrived, ({ missing }) => BigDecimal.isPositive(missing));
    yield* refuseIf(!Array.isReadonlyArrayNonEmpty(moving), () =>
      violation("nothing-received", "Nothing arrived, and nothing is lost"),
    );
    const { moves } = yield* book.post({
      kind: "transfer",
      source: sourceOf(transfer),
      ...((input.reason !== undefined || isLost) && {
        reason: input.reason ?? "lost-in-transit",
      }),
      lines: moving,
    });
    const expected = yield* rowsOf((page) =>
      arriving.repository.find(
        { eq: { companyId: transfer.companyId, supply: "transfer", documentId: transfer.id } },
        page,
      ),
    );
    yield* arriving.arrive(
      Array.flatMap(arrived, ({ line, received, missing }) =>
        Option.toArray(
          Option.map(
            Array.findFirst(expected, ({ lineId }) => lineId === line.id),
            (incoming) => ({ incoming, quantity: BigDecimal.sum(received, missing) }),
          ),
        ),
      ),
    );
    yield* allocating.afterMoves(book, moves);

    const received = Array.map(transfer.lines, (line) => receivedLine(line, arrived));
    return changed(transfer, { lines: received, status: statusOf(received) }, (next) =>
      happened(StockTransferEvent.Received, {
        ...StockTransferEvent.payloadOf(next),
        lines: Array.map(arrived, (each) => ({
          lineId: each.line.id,
          variantId: each.line.variantId,
          quantity: each.received,
          missing: each.missing,
        })),
      }),
    );
  });

  return {
    create: Effect.fnUntraced(function* (input) {
      return yield* create(
        Effect.fnUntraced(function* (book, blank) {
          const { fromWarehouseId, toWarehouseId } = input;
          yield* refuseIf(fromWarehouseId === toWarehouseId, () =>
            violation("same-warehouse", "It goes from one warehouse to another"),
          );
          yield* book.warehouseOf(fromWarehouseId);
          yield* book.warehouseOf(toWarehouseId);
          const next = new StockTransfer.StockTransfer({
            ...blank,
            id: yield* book.generate(StockTransfer.TransferId),
            fromWarehouseId,
            toWarehouseId,
            status: "draft",
            requestedOn: Option.fromUndefinedOr(input.requestedOn),
            expectedOn: Option.fromUndefinedOr(input.expectedOn),
            lines: yield* linesFor(book, input.lines),
            cancelled: Option.none(),
          });

          return {
            next,
            events: [happened(StockTransferEvent.Created, StockTransferEvent.payloadOf(next))],
          };
        }),
      );
    }),
    update: Effect.fnUntraced(function* (id, { lines, ...rest }, version) {
      return yield* change(
        { id, version, command: "update" },
        ["draft"],
        Effect.fnUntraced(function* (book, transfer) {
          return changed(
            transfer,
            { ...rest, ...(lines !== undefined && { lines: yield* linesFor(book, lines) }) },
            (next) => happened(StockTransferEvent.Updated, StockTransferEvent.payloadOf(next)),
          );
        }),
      );
    }),
    confirm: Effect.fnUntraced(function* (id, version) {
      return yield* change(
        { id, version, command: "confirm" },
        ["draft"],
        Effect.fnUntraced(function* (book, transfer) {
          yield* allocating.request(book, {
            companyId: transfer.companyId,
            ...demandOf(transfer),
            lines: Array.map(transfer.lines, ({ id: lineId, variantId, quantity, unit }) => ({
              lineId,
              variantId,
              quantity: new Quantity.Quantity({ amount: quantity, unit }),
              warehouseId: transfer.fromWarehouseId,
              ...(Option.isSome(transfer.requestedOn) && {
                requestedOn: transfer.requestedOn.value,
              }),
            })),
          });

          return changed(transfer, { status: "confirmed" }, (next) =>
            happened(StockTransferEvent.Confirmed, StockTransferEvent.payloadOf(next)),
          );
        }),
      );
    }),
    ship: Effect.fnUntraced(function* (id, version) {
      return yield* change({ id, version, command: "ship" }, ["confirmed", "in-transit"], ship);
    }),
    receive: Effect.fnUntraced(function* (id, input = {}, version) {
      return yield* change({ id, version, command: "receive" }, ["in-transit"], (book, transfer) =>
        receive(book, transfer, input),
      );
    }),
    close: Effect.fnUntraced(function* (id, version) {
      return yield* change(
        { id, version, command: "close" },
        ["in-transit"],
        Effect.fnUntraced(function* (book, transfer) {
          yield* refuseIf(
            Array.some(transfer.lines, ({ inTransit }) => Array.isReadonlyArrayNonEmpty(inTransit)),
            () =>
              violation("in-transit", "Some of it is in transit: receive it, or say it is lost", {
                transferId: id,
              }),
          );
          yield* allocating.release(book, { companyId: transfer.companyId, ...demandOf(transfer) });

          return changed(transfer, { status: "received" }, (next) =>
            happened(StockTransferEvent.Closed, StockTransferEvent.payloadOf(next)),
          );
        }),
      );
    }),
    cancel: Effect.fnUntraced(function* (id, reason, version) {
      return yield* change(
        { id, version, command: "cancel" },
        ["draft", "confirmed"],
        Effect.fnUntraced(function* (book, transfer) {
          yield* allocating.release(book, { companyId: transfer.companyId, ...demandOf(transfer) });
          const cancelled = Option.some({
            ...(yield* Audit.stamp),
            reason: Option.fromUndefinedOr(reason),
          });

          return changed(transfer, { status: "cancelled", cancelled }, (next) =>
            happened(StockTransferEvent.Cancelled, StockTransferEvent.payloadOf(next)),
          );
        }),
      );
    }),
    get: Effect.fnUntraced(function* (id) {
      return yield* repository.get(id);
    }),
    find: Effect.fnUntraced(function* (query, request) {
      return yield* repository.find(query, request);
    }),
  };
};

/** What `Transfers` calls. */
export const transfers = Effect.map(dependencies, serviceOf);
