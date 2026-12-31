/** What `Receipts` does, over the stores. */

import type { Book, Line } from "./books.js";
import { placeIn } from "./filing.js";
import { baseOf, foundOf, placeOf, receiving, sourceOf } from "./receiving.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as IncomingStock from "@thomasfosterau/effect-biz/inventory/IncomingStock";
import { violation } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
import type * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import * as StockReceipt from "@thomasfosterau/effect-biz/inventory/StockReceipt";
import * as StockReceiptEvent from "@thomasfosterau/effect-biz/inventory/StockReceiptEvent";
import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import { fieldsOf, happened, refuseIf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const dependencies = Effect.all({ receiving }, { concurrency: 1 });

const lineOf = ({ lines }: StockReceipt.StockReceipt, id: StockRecord.LineId) =>
  Effect.fromOption(
    Array.findFirst(lines, (line) => line.id === id),
    () => new BizError.NotFound({ entity: "StockReceiptLine", id }),
  );

const serviceOf = ({
  receiving: { repository, receipts, afterMoves, linesFor, expectedOf, post },
}: Effect.Success<typeof dependencies>): Receipts.Implementation => {
  const { create, change } = receipts;

  /** Moves goods within the warehouse, and shares out what may now be picked. */
  const relocate = Effect.fnUntraced(function* (
    book: Book,
    receipt: StockReceipt.StockReceipt,
    kind: StockMove.Kind,
    lines: ReadonlyArray<Line>,
  ) {
    if (!Array.isReadonlyArrayNonEmpty(lines)) return;
    const { moves } = yield* book.post({ kind, source: sourceOf(receipt), lines });
    yield* afterMoves(book, moves);
  });

  const inspectLine = Effect.fnUntraced(function* (
    book: Book,
    receipt: StockReceipt.StockReceipt,
    input: StockReceipt.InspectInput["lines"][number],
  ) {
    const { accepted = Decimal.zero, rejected = Decimal.zero, lineId } = input;
    const line = yield* lineOf(receipt, lineId);
    const inspected = {
      accepted: BigDecimal.sum(line.inspected.accepted, accepted),
      rejected: BigDecimal.sum(line.inspected.rejected, rejected),
    };
    yield* refuseIf(line.outcome !== "held", () =>
      violation("not-held", "It was not held for inspection", { lineId }),
    );
    yield* refuseIf(
      BigDecimal.isGreaterThan(
        BigDecimal.sum(inspected.accepted, inspected.rejected),
        line.quantity.amount,
      ),
      () => violation("more-than-held", "That is more than was held", { lineId }),
    );
    const { defaults } = yield* book.warehouseOf(receipt.warehouseId);
    const from = yield* placeOf(book, receipt.warehouseId, line);

    const unit = { unit: line.quantity.unit };
    const parts = Array.filter(
      [
        { amount: accepted, to: input.locationId ?? defaults.stock, outcome: "accepted" as const },
        { amount: rejected, to: defaults.scrap, outcome: "rejected" as const },
      ],
      ({ amount }) => BigDecimal.isPositive(amount),
    );
    return {
      line: { ...line, inspected },
      moving: Array.map(parts, ({ amount, to, outcome }): Line => ({
        kind: outcome === "rejected" ? "scrap" : "transfer",
        variantId: line.variantId,
        quantity: new Quantity.Quantity({ amount, ...unit }),
        from,
        to: placeIn(receipt.warehouseId, to),
        sourceLineId: line.id,
        ...(Option.isSome(line.lot) && { lot: line.lot.value }),
      })),
      found: yield* Effect.forEach(
        parts,
        ({ amount, outcome }) =>
          Effect.map(
            baseOf(book, {
              variantId: line.variantId,
              quantity: new Quantity.Quantity({ amount, ...unit }),
            }),
            (quantity) =>
              foundOf(line, {
                quantity,
                outcome,
                reason: Option.fromUndefinedOr(input.reason),
              }),
          ),
        { concurrency: 1 },
      ),
    };
  });

  return {
    create: Effect.fnUntraced(function* (input) {
      return yield* create(
        Effect.fnUntraced(function* (book, blank) {
          yield* book.warehouseOf(input.warehouseId);
          const origin = Option.fromUndefinedOr(input.origin);
          const lines =
            input.lines ??
            Array.flatMap(
              yield* expectedOf(book, origin),
              (each): ReadonlyArray<StockReceipt.LineInput> => {
                const amount = IncomingStock.openOf(each);
                return each.warehouseId === input.warehouseId && BigDecimal.isPositive(amount)
                  ? [
                      {
                        sourceLineId: each.lineId,
                        variantId: each.variantId,
                        quantity: new Quantity.Quantity({ amount, unit: each.unit }),
                      },
                    ]
                  : [];
              },
            );
          yield* refuseIf(!Array.isReadonlyArrayNonEmpty(lines), () =>
            violation("nothing-expected", "Nothing is expected here of that document"),
          );
          const next = new StockReceipt.StockReceipt({
            ...blank,
            id: yield* book.generate(StockReceipt.ReceiptId),
            warehouseId: input.warehouseId,
            status: "draft",
            origin,
            reference: Option.fromUndefinedOr(input.reference),
            lines: yield* linesFor(book, lines),
            postingId: Option.none(),
            posted: Option.none(),
            cancelled: Option.none(),
          });

          return {
            next,
            events: [happened(StockReceiptEvent.Created, StockReceiptEvent.payloadOf(next))],
          };
        }),
      );
    }),
    update: Effect.fnUntraced(function* (id, { lines, reference }, version) {
      return yield* change(
        { id, version, command: "update" },
        ["draft"],
        Effect.fnUntraced(function* (book, receipt) {
          const next = new StockReceipt.StockReceipt({
            ...fieldsOf(receipt),
            ...(reference !== undefined && { reference }),
            ...(lines !== undefined && { lines: yield* linesFor(book, lines) }),
          });

          return {
            next,
            events: [happened(StockReceiptEvent.Updated, StockReceiptEvent.payloadOf(next))],
          };
        }),
      );
    }),
    post: Effect.fnUntraced(function* (id, version) {
      return yield* change({ id, version, command: "post" }, ["draft"], post);
    }),
    inspect: Effect.fnUntraced(function* (id, input, version) {
      yield* refuseIf(
        Array.dedupe(Array.map(input.lines, ({ lineId }) => lineId)).length < input.lines.length,
        () => violation("same-line", "Name each line once"),
      );
      return yield* change(
        { id, version, command: "inspect" },
        ["posted"],
        Effect.fnUntraced(function* (book, receipt) {
          const done = yield* Effect.forEach(
            input.lines,
            (line) => inspectLine(book, receipt, line),
            { concurrency: 1 },
          );
          yield* relocate(
            book,
            receipt,
            "transfer",
            Array.flatMap(done, ({ moving }) => moving),
          );

          const next = new StockReceipt.StockReceipt({
            ...fieldsOf(receipt),
            lines: Array.map(receipt.lines, (line) =>
              Option.getOrElse(
                Array.findFirst(
                  Array.map(done, (each) => each.line),
                  (each) => each.id === line.id,
                ),
                () => line,
              ),
            ),
          });
          return {
            next,
            events: [
              happened(StockReceiptEvent.Inspected, {
                ...StockReceiptEvent.payloadOf(next),
                lines: Array.flatMap(done, ({ found }) => found),
              }),
            ],
          };
        }),
      );
    }),
    putAway: Effect.fnUntraced(function* (id, input, version) {
      return yield* change(
        { id, version, command: "put-away" },
        ["posted"],
        Effect.fnUntraced(function* (book, receipt) {
          const { warehouseId } = receipt;
          const { defaults } = yield* book.warehouseOf(warehouseId);
          const lines = yield* Effect.forEach(
            input.lines,
            Effect.fnUntraced(function* ({ lineId, locationId, quantity }) {
              const line = yield* lineOf(receipt, lineId);
              yield* refuseIf(line.outcome !== "accepted", () =>
                violation("not-accepted", "Only goods that were accepted are put away", { lineId }),
              );

              return {
                variantId: line.variantId,
                quantity: quantity ?? line.quantity,
                from: yield* placeOf(book, warehouseId, line),
                to: placeIn(warehouseId, locationId ?? defaults.stock),
                sourceLineId: line.id,
                ...(Option.isSome(line.lot) && { lot: line.lot.value }),
              } satisfies Line;
            }),
            { concurrency: 1 },
          );
          yield* relocate(book, receipt, "transfer", lines);

          return { next: receipt, events: [] };
        }),
      );
    }),
    cancel: Effect.fnUntraced(function* (id, reason, version) {
      return yield* change(
        { id, version, command: "cancel" },
        ["draft"],
        Effect.fnUntraced(function* (_book, receipt) {
          const next = new StockReceipt.StockReceipt({
            ...fieldsOf(receipt),
            status: "cancelled",
            cancelled: Option.some({
              ...(yield* Audit.stamp),
              reason: Option.fromUndefinedOr(reason),
            }),
          });

          return {
            next,
            events: [happened(StockReceiptEvent.Cancelled, StockReceiptEvent.payloadOf(next))],
          };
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

/** What `Receipts` calls. */
export const receipts = Effect.map(dependencies, serviceOf);
