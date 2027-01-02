/** What a posting for a work order does to what was promised to it, and what was expected of it. */

import type { allocator } from "./allocating.js";
import { type Book, type Line, rowsOf } from "./books.js";
import type { arrivalKeeping } from "./incoming.js";
import { baseOf, costFrom } from "./receiving.js";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as IncomingStock from "@thomasfosterau/effect-biz/inventory/IncomingStock";
import { violation } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import type * as Reservation from "@thomasfosterau/effect-biz/inventory/Reservation";
import type * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const given = Option.fromUndefinedOr;

/** What names the same variant, at the end of a move that is in the same warehouse. */
const isFor =
  (variantId: string, place: StockRecord.Place) =>
  (each: { readonly variantId: string; readonly warehouseId: string }) =>
    each.variantId === variantId &&
    StockRecord.isLocation(place) &&
    place.warehouseId === each.warehouseId;

/** What settles the promises of a posting. */
export const promising = (
  { ofDocument, fulfil }: Pick<ReturnType<typeof allocator>, "ofDocument" | "fulfil">,
  arriving: Effect.Success<typeof arrivalKeeping>,
) => {
  /** What the document that moves are for was to bring. */
  const expectedOf = (book: Book, source: Option.Option<StockRecord.Source>) =>
    Option.match(source, {
      onNone: () => Effect.succeed(Array.empty<IncomingStock.IncomingStock>()),
      onSome: ({ id: documentId }) =>
        rowsOf((page) =>
          arriving.repository.find(
            { eq: { companyId: book.company.id, supply: "work-order", documentId } },
            page,
          ),
        ),
    });

  /** Lets what a line takes leave its promise, and says how much of it was set aside there. */
  const taken = Effect.fnUntraced(function* (
    book: Book,
    promised: ReadonlyArray<Reservation.Reservation>,
    { reservationId, ...line }: StockMove.Line,
  ) {
    if (reservationId === undefined) return line;
    const { from, lotId, lot, variantId } = line;
    if (lot !== undefined) {
      return yield* new BizError.ValidationError({
        issues: [
          new BizError.Issue({
            path: ["lines", "lot"],
            message: "What is promised names its lot by id",
          }),
        ],
      });
    }
    const isPromised = Array.some(
      promised,
      (each) => each.id === reservationId && isFor(variantId, from)(each),
    );
    if (!isPromised || !StockRecord.isLocation(from)) {
      return yield* violation("unknown-reservation", "Nothing of it was promised so", {
        reservationId,
      });
    }
    const { amount } = yield* baseOf(book, line);
    const picks = yield* fulfil(book, reservationId, [
      { locationId: from.locationId, lotId: given(lotId), quantity: amount },
    ]);

    return {
      ...line,
      reserved: BigDecimal.sumAll(Array.map(picks, ({ reserved }) => reserved)),
    };
  });

  return {
    /** The lines as a book posts them, and what to record once it has. */
    settle: Effect.fnUntraced(function* (
      book: Book,
      { source: of, lines }: Pick<StockMove.PostInput, "source" | "lines">,
    ) {
      const source = given(of);
      yield* book.productsFor(Array.map(lines, ({ variantId }) => variantId));
      const promised =
        Option.isSome(source) &&
        Array.some(lines, ({ reservationId }) => reservationId !== undefined)
          ? yield* ofDocument(book, { demand: "work-order", documentId: source.value.id })
          : [];
      const expected = yield* Array.some(lines, ({ incomingId }) => incomingId !== undefined)
        ? expectedOf(book, source)
        : Effect.succeed([]);
      const settled = yield* Effect.forEach(
        lines,
        Effect.fnUntraced(function* ({ incomingId, ...line }) {
          const moving: Line = yield* taken(book, promised, line);
          if (incomingId === undefined) return { line: moving, arrived: [] };
          const incoming = yield* Effect.fromOption(
            Array.findFirst(
              expected,
              (each) => each.id === incomingId && isFor(line.variantId, line.to)(each),
            ),
            () => violation("unknown-incoming", "Nothing of it was expected so", { incomingId }),
          );
          const { amount } = yield* baseOf(book, line);
          const unitCost = yield* costFrom(
            book,
            { ...line, unitCost: given(line.unitCost) },
            Option.some(incoming),
          );

          return {
            line: { ...moving, ...(Option.isSome(unitCost) && { unitCost: unitCost.value }) },
            arrived: [{ incoming, quantity: amount }],
          };
        }),
        { concurrency: 1 },
      );

      return {
        lines: Array.map(settled, ({ line }) => line),
        arrived: Array.flatMap(settled, ({ arrived }) => arrived),
      };
    }),
  };
};
