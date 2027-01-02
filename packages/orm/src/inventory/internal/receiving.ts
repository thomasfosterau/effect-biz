/** What taking goods in is made with: for the receipt service, and for returns that sales received. */

import { allocator } from "./allocating.js";
import { type Book, type Line, rowsOf } from "./books.js";
import { filing, placeIn, placeOutside } from "./filing.js";
import { arrivalKeeping } from "./incoming.js";
import { InventoryStores } from "./stores.js";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import type * as IncomingStock from "@thomasfosterau/effect-biz/inventory/IncomingStock";
import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import { Costing } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import * as StockReceipt from "@thomasfosterau/effect-biz/inventory/StockReceipt";
import * as StockReceiptEvent from "@thomasfosterau/effect-biz/inventory/StockReceiptEvent";
import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import * as Money from "@thomasfosterau/effect-biz/Money";
import { fieldsOf, happened } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const nothingInspected: StockReceipt.Inspected = {
  accepted: Decimal.zero,
  rejected: Decimal.zero,
};

/** Where goods come from, and why they move, by the document they are of. */
const comingFrom = ({ origin }: StockReceipt.StockReceipt) =>
  Option.exists(origin, ({ kind }) => kind === "sales-return")
    ? { kind: "return" as const, from: placeOutside("customer") }
    : Option.exists(origin, ({ kind }) => kind === "work-order")
      ? { kind: "production-output" as const, from: placeOutside("production") }
      : { kind: "receipt" as const, from: placeOutside("supplier") };

/** Where a line's goods are put, unless it says. */
export const placeOf = Effect.fnUntraced(function* (
  book: Book,
  warehouseId: Location.WarehouseId,
  { outcome, locationId }: Pick<StockReceipt.ReceiptLine, "outcome" | "locationId">,
) {
  const { defaults } = yield* book.warehouseOf(warehouseId);

  return placeIn(
    warehouseId,
    Option.getOrElse(locationId, () => (outcome === "held" ? defaults.quality : defaults.stock)),
  );
});

export const sourceOf = ({ id }: StockReceipt.StockReceipt): StockRecord.Source => ({
  kind: StockReceipt.ENTITY,
  id,
});

export const foundOf = (
  { id, sourceLineId, variantId, quantity, outcome, reason }: StockReceipt.ReceiptLine,
  change: Partial<StockReceiptEvent.Found> = {},
): StockReceiptEvent.Found => ({
  lineId: id,
  sourceLineId,
  variantId,
  quantity,
  outcome,
  reason,
  ...change,
});

/** How much a line is, or some of it, in the base unit of what it is of. */
export const baseOf = (
  book: Book,
  { variantId, quantity }: Pick<StockReceipt.ReceiptLine, "variantId" | "quantity">,
) => Effect.flatMap(book.productOf(variantId), (product) => book.inBase(product, quantity));

/** What some stock cost by what it was expected as, for one of the unit it was counted in. */
export const costFrom = Effect.fnUntraced(function* (
  book: Book,
  line: Pick<StockReceipt.ReceiptLine, "variantId" | "quantity" | "unitCost">,
  incoming: Option.Option<IncomingStock.IncomingStock>,
) {
  const unitCost = Option.flatMap(incoming, (each) => each.unitCost);
  if (Option.isSome(line.unitCost) || Option.isNone(unitCost)) return line.unitCost;
  const { amount } = yield* baseOf(book, line);

  return Option.map(
    Decimal.divide(
      BigDecimal.multiply(unitCost.value.amount, amount),
      line.quantity.amount,
      Costing.unitCostRounding,
    ),
    (each) => Money.make(each, unitCost.value.currency),
  );
});

/** What takes goods in. */
export const receiving = Effect.map(
  Effect.all(
    {
      filing,
      arriving: arrivalKeeping,
      repository: InventoryStores.from("receipts"),
    },
    { concurrency: 1 },
  ),
  ({ filing: { books, of }, arriving, repository }) => {
    const receipts = of(StockReceipt.ENTITY, StockReceipt.documentType, repository);
    const { afterMoves } = allocator(books);

    const linesFor = Effect.fnUntraced(function* (
      book: Book,
      inputs: ReadonlyArray<StockReceipt.LineInput>,
    ) {
      yield* book.productsFor(Array.map(inputs, ({ variantId }) => variantId));
      return yield* Effect.forEach(
        inputs,
        Effect.fnUntraced(function* (line) {
          return {
            id: yield* book.generate(StockRecord.LineId),
            sourceLineId: Option.fromUndefinedOr(line.sourceLineId),
            variantId: line.variantId,
            quantity: line.quantity,
            lot: Option.fromUndefinedOr(line.lot),
            outcome: line.outcome ?? "accepted",
            reason: Option.fromUndefinedOr(line.reason),
            locationId: Option.fromUndefinedOr(line.locationId),
            unitCost: Option.fromUndefinedOr(line.unitCost),
            dimensions: line.dimensions ?? DimensionSet.empty,
            inspected: nothingInspected,
          } satisfies StockReceipt.ReceiptLine;
        }),
        { concurrency: 1 },
      );
    });

    /** What a document is still to bring, which may be nothing that anybody said. */
    const expectedOf = (book: Book, origin: Option.Option<StockReceipt.Origin>) =>
      Option.match(
        Option.filter(origin, ({ kind }) => kind !== "sales-return"),
        {
          onNone: () => Effect.succeed([]),
          onSome: ({ id }) =>
            rowsOf((page) =>
              arriving.repository.find(
                { eq: { companyId: book.company.id, documentId: id } },
                page,
              ),
            ),
        },
      );

    const post = Effect.fnUntraced(function* (book: Book, receipt: StockReceipt.StockReceipt) {
      const expected = yield* expectedOf(book, receipt.origin);
      const { kind, from } = comingFrom(receipt);
      const comings = yield* Effect.forEach(
        receipt.lines,
        Effect.fnUntraced(function* (line) {
          const incoming = Option.flatMap(line.sourceLineId, (lineId) =>
            Array.findFirst(expected, (each) => each.lineId === lineId),
          );
          return { line, incoming, unitCost: yield* costFrom(book, line, incoming) };
        }),
        { concurrency: 1 },
      );
      const isIn = ({ line: { outcome } }: (typeof comings)[number]) => outcome !== "rejected";
      const taken = Array.filter(comings, isIn);
      const moving = yield* Effect.forEach(
        taken,
        Effect.fnUntraced(function* ({ line, unitCost }) {
          return {
            variantId: line.variantId,
            quantity: line.quantity,
            from,
            to: yield* placeOf(book, receipt.warehouseId, line),
            sourceLineId: line.id,
            dimensions: line.dimensions,
            ...(Option.isSome(line.lot) && { lot: line.lot.value }),
            ...(Option.isSome(unitCost) && { unitCost: unitCost.value }),
          } satisfies Line;
        }),
        { concurrency: 1 },
      );
      const posting = yield* Array.isReadonlyArrayNonEmpty(moving)
        ? Effect.asSome(book.post({ kind, source: sourceOf(receipt), lines: moving }))
        : Effect.succeedNone;
      const awaited = Array.flatMap(taken, ({ line, incoming }) =>
        Option.toArray(Option.map(incoming, (each) => ({ line, incoming: each }))),
      );
      const arrived = yield* Effect.forEach(
        awaited,
        Effect.fnUntraced(function* ({ line, incoming }) {
          const { amount } = yield* baseOf(book, line);

          return { incoming, quantity: amount };
        }),
        { concurrency: 1 },
      );
      yield* arriving.arrive(arrived);
      const moves = Option.match(posting, { onNone: () => [], onSome: (each) => each.moves });
      yield* afterMoves(book, moves);
      const next = new StockReceipt.StockReceipt({
        ...fieldsOf(receipt),
        status: "posted",
        postingId: Option.map(posting, ({ id }) => id),
        posted: Option.some({ ...(yield* Audit.stamp), reason: Option.none() }),
      });

      return {
        next,
        events: [
          happened(StockReceiptEvent.Posted, {
            ...StockReceiptEvent.payloadOf(next),
            lines: yield* Effect.forEach(
              next.lines,
              (line) => Effect.map(baseOf(book, line), (quantity) => foundOf(line, { quantity })),
              { concurrency: 1 },
            ),
          }),
        ],
      };
    });

    return { books, repository, receipts, afterMoves, linesFor, expectedOf, post };
  },
);
