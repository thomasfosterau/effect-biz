/** Makes what stock there is said to be what somebody found, for adjustments and stocktakes. */

import { allocator } from "./allocating.js";
import type { Book, Line } from "./books.js";
import { filing, placeIn, placeOutside } from "./filing.js";
import { InventoryStores } from "./stores.js";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import { Costing } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import * as StockAdjustment from "@thomasfosterau/effect-biz/inventory/StockAdjustment";
import * as StockAdjustmentEvent from "@thomasfosterau/effect-biz/inventory/StockAdjustmentEvent";
import * as StockLevel from "@thomasfosterau/effect-biz/inventory/StockLevel";
import type * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import type * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import * as Stocktake from "@thomasfosterau/effect-biz/inventory/Stocktake";
import * as StocktakeEvent from "@thomasfosterau/effect-biz/inventory/StocktakeEvent";
import * as Money from "@thomasfosterau/effect-biz/Money";
import { fieldsOf, happened, type Decided } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import type * as ApprovalRequest from "@thomasfosterau/effect-biz/workflow/ApprovalRequest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/** How there is more or less of something somewhere. */
interface Correction extends Pick<
  Line,
  "variantId" | "lotId" | "lot" | "sourceLineId" | "unitCost" | "dimensions"
> {
  readonly locationId: StockRecord.Inside["locationId"];
  readonly change: Quantity.Quantity;
}

/** How an approval ended. */
export interface Verdict {
  readonly requestId: ApprovalRequest.RequestId;
  readonly outcome: "approved" | "rejected" | "withdrawn";
}

const absolute = ({ amount, unit }: Quantity.Quantity) =>
  new Quantity.Quantity({ amount: BigDecimal.abs(amount), unit });

/** The lines of a stocktake that were not as expected. */
const differencesOf = ({ lines }: Stocktake.Stocktake) =>
  Array.flatMap(lines, (line) =>
    Option.toArray(
      Option.map(
        Option.filter(Stocktake.varianceOf(line), (by) => !BigDecimal.isZero(by)),
        (by) => ({ line, by }),
      ),
    ),
  );

const correctionsOfAdjustment = ({
  lines,
}: StockAdjustment.StockAdjustment): ReadonlyArray<Correction> =>
  Array.map(lines, ({ id, locationId, variantId, lot, change, unitCost, dimensions }) => ({
    locationId,
    variantId,
    change,
    dimensions,
    sourceLineId: id,
    ...(Option.isSome(lot) && { lot: lot.value }),
    ...(Option.isSome(unitCost) && { unitCost: unitCost.value }),
  }));

const correctionsOfStocktake = (stocktake: Stocktake.Stocktake): ReadonlyArray<Correction> =>
  Array.map(differencesOf(stocktake), ({ line, by }) => ({
    locationId: line.locationId,
    variantId: line.variantId,
    change: new Quantity.Quantity({ amount: by, unit: line.unit }),
    sourceLineId: line.id,
    ...(Option.isSome(line.lotId) && { lotId: line.lotId.value }),
  }));

const isFor = (submission: Option.Option<StockRecord.Submission>, { requestId }: Verdict) =>
  Option.exists(submission, (each) => each.requestId === requestId);

/** What corrects stock: adjustments and stocktakes, approved or not. */
export const correcting = Effect.map(
  Effect.all(
    {
      filing,
      adjustments: InventoryStores.from("adjustments"),
      stocktakes: InventoryStores.from("stocktakes"),
    },
    { concurrency: 1 },
  ),
  ({ filing: { books, of }, adjustments, stocktakes }) => {
    const { afterMoves } = allocator(books);

    /** What corrections come to, more and less alike, in the base currency. */
    const valueOf = Effect.fnUntraced(function* (
      book: Book,
      corrections: ReadonlyArray<Correction>,
    ) {
      const { baseCurrency, rounding } = book.company;
      yield* book.takeCosts(Array.dedupe(Array.map(corrections, ({ variantId }) => variantId)));
      const values = yield* Effect.forEach(
        corrections,
        Effect.fnUntraced(function* ({ variantId, change, unitCost }) {
          const quantity = absolute(change);
          if (unitCost !== undefined) {
            const rate = yield* books.rates.rate({
              from: unitCost.currency,
              to: baseCurrency,
              on: book.today,
            });
            const { amount } = yield* Effect.fromResult(
              ExchangeRate.convert(
                Money.multiply(unitCost, quantity.amount),
                rate,
                new Rounding.RoundingPolicy({
                  mode: rounding.mode,
                  scale: Currency.minorUnits(baseCurrency),
                }),
              ),
            );
            return amount;
          }
          const product = yield* book.productOf(variantId);
          const { amount } = yield* book.inBase(product, quantity);
          const cost = Costing.currentCost(yield* book.costFor(product, variantId));

          return book.round(
            BigDecimal.multiply(
              amount,
              Option.getOrElse(cost, () => Decimal.zero),
            ),
          );
        }),
        { concurrency: 1 },
      );

      return Money.make(BigDecimal.sumAll(values), baseCurrency);
    });

    /** Posts corrections. What was set aside of what is not there is given up. */
    const correct = Effect.fnUntraced(function* (
      book: Book,
      warehouseId: StockRecord.Inside["warehouseId"],
      source: StockRecord.Source,
      reason: string,
      corrections: ReadonlyArray<Correction>,
    ) {
      if (!Array.isReadonlyArrayNonEmpty(corrections)) return Option.none<StockMove.PostingId>();
      const { id, moves } = yield* book.post({
        kind: "adjustment",
        source,
        reason,
        lines: Array.map(corrections, ({ locationId, change, unitCost, ...line }): Line => {
          const there = placeIn(warehouseId, locationId);
          const nowhere = placeOutside("adjustment");
          return BigDecimal.isPositive(change.amount)
            ? {
                ...line,
                ...(unitCost !== undefined && { unitCost }),
                quantity: change,
                from: nowhere,
                to: there,
              }
            : { ...line, quantity: absolute(change), from: there, to: nowhere };
        }),
      });
      yield* afterMoves(book, moves);

      return Option.some(id);
    });

    const postAdjustment = Effect.fnUntraced(function* (
      book: Book,
      adjustment: StockAdjustment.StockAdjustment,
    ): Effect.fn.Return<
      Decided<StockAdjustment.StockAdjustment>,
      Effect.Error<ReturnType<typeof correct>>,
      Effect.Services<ReturnType<typeof correct>>
    > {
      const postingId = yield* correct(
        book,
        adjustment.warehouseId,
        { kind: StockAdjustment.ENTITY, id: adjustment.id },
        adjustment.reason,
        correctionsOfAdjustment(adjustment),
      );

      const next = new StockAdjustment.StockAdjustment({
        ...fieldsOf(adjustment),
        status: "posted",
        submission: Option.none(),
        postingId,
      });
      return {
        next,
        events: [happened(StockAdjustmentEvent.Posted, StockAdjustmentEvent.payloadOf(next))],
      };
    });

    const postStocktake = Effect.fnUntraced(function* (
      book: Book,
      stocktake: Stocktake.Stocktake,
    ): Effect.fn.Return<
      Decided<Stocktake.Stocktake>,
      Effect.Error<ReturnType<typeof correct>>,
      Effect.Services<ReturnType<typeof correct>>
    > {
      const { warehouseId, lines } = stocktake;
      const counted = Array.filter(lines, (line) => Option.isSome(line.counted));
      yield* book.productsFor(Array.map(counted, ({ variantId }) => variantId));
      yield* book.takeStock(
        warehouseId,
        Array.dedupe(Array.map(counted, ({ variantId }) => variantId)),
      );
      const postingId = yield* correct(
        book,
        warehouseId,
        { kind: Stocktake.ENTITY, id: stocktake.id },
        "stocktake",
        correctionsOfStocktake(stocktake),
      );
      const countedAt = Option.some(yield* DateTime.now);
      yield* Effect.forEach(
        counted,
        Effect.fnUntraced(function* (line) {
          const level = yield* book.levelAt({ warehouseId, locationId: line.locationId }, line);
          // What there never was any of, and is not, has no level to mark.
          if (level.isEmpty) return;
          yield* book.levels.put(new StockLevel.StockLevel({ ...fieldsOf(level), countedAt }));
        }),
        { concurrency: 1, discard: true },
      );

      const next = new Stocktake.Stocktake({
        ...fieldsOf(stocktake),
        status: "posted",
        submission: Option.none(),
        postingId,
      });
      return {
        next,
        events: [
          happened(StocktakeEvent.Posted, {
            ...StocktakeEvent.payloadOf(next),
            differences: Array.map(
              differencesOf(next),
              ({ line: { locationId, variantId }, by }) => ({ locationId, variantId, by }),
            ),
          }),
        ],
      };
    });

    return {
      books,
      adjustments,
      stocktakes,
      adjusting: of(StockAdjustment.ENTITY, StockAdjustment.documentType, adjustments),
      counting: of(Stocktake.ENTITY, Stocktake.documentType, stocktakes),
      valueOfAdjustment: (book: Book, each: StockAdjustment.StockAdjustment) =>
        valueOf(book, correctionsOfAdjustment(each)),
      valueOfStocktake: (book: Book, each: Stocktake.Stocktake) =>
        valueOf(book, correctionsOfStocktake(each)),
      /** Whether corrections of some value wait for somebody to approve them. */
      isAbove: ({ rules }: Book, value: Money.Money) =>
        Option.exists(rules.approveAbove, ({ amount }) =>
          BigDecimal.isGreaterThan(value.amount, amount),
        ),
      postAdjustment,
      postStocktake,
      /** What an adjustment is once its approval ended, if it waits for that one. */
      settleAdjustment: (
        book: Book,
        current: StockAdjustment.StockAdjustment,
        verdict: Verdict,
      ): ReturnType<typeof postAdjustment> => {
        if (!isFor(current.submission, verdict)) {
          return Effect.succeed({ next: current, events: [] });
        }
        if (verdict.outcome === "approved") return postAdjustment(book, current);
        const isRejected = verdict.outcome === "rejected";
        const next = new StockAdjustment.StockAdjustment({
          ...fieldsOf(current),
          status: isRejected ? "rejected" : "draft",
          submission: Option.none(),
        });
        return Effect.succeed({
          next,
          events: [
            happened(
              isRejected ? StockAdjustmentEvent.Rejected : StockAdjustmentEvent.Updated,
              StockAdjustmentEvent.payloadOf(next),
            ),
          ],
        });
      },
      /** What a stocktake is once its approval ended, if it waits for that one: to be counted again, unless approved. */
      settleStocktake: (
        book: Book,
        current: Stocktake.Stocktake,
        verdict: Verdict,
      ): ReturnType<typeof postStocktake> => {
        if (!isFor(current.submission, verdict)) {
          return Effect.succeed({ next: current, events: [] });
        }
        if (verdict.outcome === "approved") return postStocktake(book, current);
        const next = new Stocktake.Stocktake({
          ...fieldsOf(current),
          status: "counting",
          submission: Option.none(),
        });
        return Effect.succeed({
          next,
          events: [happened(StocktakeEvent.Updated, StocktakeEvent.payloadOf(next))],
        });
      },
    };
  },
);
