/** What `Adjustments` does, over the stores. */

import type { Book } from "./books.js";
import { correcting } from "./correcting.js";
import { placeIn } from "./filing.js";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as Adjustments from "@thomasfosterau/effect-biz/inventory/Adjustments";
import * as StockAdjustment from "@thomasfosterau/effect-biz/inventory/StockAdjustment";
import * as StockAdjustmentEvent from "@thomasfosterau/effect-biz/inventory/StockAdjustmentEvent";
import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import { fieldsOf, happened } from "@thomasfosterau/effect-biz/ProviderInternal";
import { approving } from "@thomasfosterau/effect-biz/workflow/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const dependencies = Effect.all({ correcting, approving }, { concurrency: 1 });

const serviceOf = ({
  correcting: {
    adjustments: repository,
    adjusting: { create, change },
    valueOfAdjustment,
    isAbove,
    postAdjustment,
  },
  approving: { ask, withdraw },
}: Effect.Success<typeof dependencies>): Adjustments.Implementation => {
  const linesFor = Effect.fnUntraced(function* (
    book: Book,
    warehouseId: StockRecord.Inside["warehouseId"],
    inputs: ReadonlyArray<StockAdjustment.LineInput>,
  ) {
    yield* book.productsFor(Array.map(inputs, ({ variantId }) => variantId));
    return yield* Effect.forEach(
      inputs,
      Effect.fnUntraced(function* ({ lot, unitCost, dimensions = DimensionSet.empty, ...line }) {
        yield* book.checkPlace(placeIn(warehouseId, line.locationId), false);

        return {
          ...line,
          id: yield* book.generate(StockRecord.LineId),
          lot: Option.fromUndefinedOr(lot),
          unitCost: Option.fromUndefinedOr(unitCost),
          dimensions,
        } satisfies StockAdjustment.AdjustmentLine;
      }),
      { concurrency: 1 },
    );
  });

  return {
    create: Effect.fnUntraced(function* ({ lines, notes, ...input }) {
      return yield* create(
        Effect.fnUntraced(function* (book, blank) {
          yield* book.warehouseOf(input.warehouseId);
          const next = new StockAdjustment.StockAdjustment({
            ...blank,
            ...input,
            id: yield* book.generate(StockAdjustment.AdjustmentId),
            status: "draft",
            notes: Option.fromUndefinedOr(notes),
            lines: yield* linesFor(book, input.warehouseId, lines),
            value: Option.none(),
            submission: Option.none(),
            postingId: Option.none(),
          });

          return {
            next,
            events: [happened(StockAdjustmentEvent.Created, StockAdjustmentEvent.payloadOf(next))],
          };
        }),
      );
    }),
    update: Effect.fnUntraced(function* (id, { lines, ...rest }, version) {
      return yield* change(
        { id, version, command: "update" },
        ["draft", "rejected"],
        Effect.fnUntraced(function* (book, adjustment) {
          const next = new StockAdjustment.StockAdjustment({
            ...fieldsOf(adjustment),
            ...rest,
            status: "draft",
            ...(lines !== undefined && {
              lines: yield* linesFor(book, adjustment.warehouseId, lines),
            }),
          });

          return {
            next,
            events: [happened(StockAdjustmentEvent.Updated, StockAdjustmentEvent.payloadOf(next))],
          };
        }),
      );
    }),
    submit: Effect.fnUntraced(function* (id, comment, version) {
      return yield* change(
        { id, version, command: "submit" },
        ["draft"],
        Effect.fnUntraced(function* (book, adjustment) {
          const value = yield* valueOfAdjustment(book, adjustment);
          const valued = new StockAdjustment.StockAdjustment({
            ...fieldsOf(adjustment),
            value: Option.some(value),
          });
          const submission = isAbove(book, value)
            ? yield* ask(StockAdjustment.ENTITY, id, { amount: value }, comment)
            : Option.none();
          if (Option.isNone(submission)) return yield* postAdjustment(book, valued);

          const next = new StockAdjustment.StockAdjustment({
            ...fieldsOf(valued),
            status: "submitted",
            submission,
          });
          return {
            next,
            events: [
              happened(StockAdjustmentEvent.Submitted, StockAdjustmentEvent.payloadOf(next)),
            ],
          };
        }),
        { isForced: true },
      );
    }),
    cancel: Effect.fnUntraced(function* (id, version) {
      return yield* change(
        { id, version, command: "cancel" },
        ["draft", "submitted", "rejected"],
        Effect.fnUntraced(function* (_book, adjustment) {
          yield* withdraw(adjustment.submission);

          const next = new StockAdjustment.StockAdjustment({
            ...fieldsOf(adjustment),
            status: "cancelled",
            submission: Option.none(),
          });
          return {
            next,
            events: [
              happened(StockAdjustmentEvent.Cancelled, StockAdjustmentEvent.payloadOf(next)),
            ],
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

/** What `Adjustments` calls. */
export const adjustments = Effect.map(dependencies, serviceOf);
