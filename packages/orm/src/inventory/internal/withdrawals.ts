/** What `Withdrawals` does, over the stores. */

import { allocator } from "./allocating.js";
import { type Book, bookkeeping } from "./books.js";
import { placeIn, placeOutside } from "./filing.js";
import { placeOf } from "./receiving.js";
import { InventoryStores } from "./stores.js";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import { violation } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import type * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import * as StockReceipt from "@thomasfosterau/effect-biz/inventory/StockReceipt";
import type * as Withdrawal from "@thomasfosterau/effect-biz/inventory/Withdrawal";
import type * as Withdrawals from "@thomasfosterau/effect-biz/inventory/Withdrawals";
import * as Money from "@thomasfosterau/effect-biz/Money";
import { dateAt, expecting, refuseIf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

type OfReceipt = Extract<Withdrawal.Goods, { readonly kind: "receipt" }>;
type OfStock = Extract<Withdrawal.Goods, { readonly kind: "stock" }>;

const dependencies = Effect.all(
  { books: bookkeeping, receipts: InventoryStores.from("receipts") },
  { concurrency: 1 },
);

/** How much of a line was good, once all of it was looked at. */
const acceptedOf = ({ id: lineId, outcome, quantity, inspected }: StockReceipt.ReceiptLine) =>
  Effect.gen(function* () {
    if (outcome === "accepted") return quantity;
    const { accepted, rejected } = inspected;
    yield* refuseIf(
      outcome === "rejected" ||
        !BigDecimal.isPositive(accepted) ||
        !BigDecimal.equals(BigDecimal.sum(accepted, rejected), quantity.amount),
      () => violation("not-accepted", "It was not accepted, or is still to be", { lineId }),
    );

    return new Quantity.Quantity({ amount: accepted, unit: quantity.unit });
  });

const serviceOf = ({
  books,
  receipts,
}: Effect.Success<typeof dependencies>): Withdrawals.Implementation => {
  const { afterMoves } = allocator(books);
  const to = placeOutside("adjustment");

  /** The goods of a receipt's line, and the day they came. */
  const ofReceipt = Effect.fnUntraced(function* (
    book: Book,
    { receiptId, lineId, locationId }: OfReceipt,
  ) {
    const receipt = yield* receipts.get(receiptId);
    const line = Array.findFirst(receipt.lines, ({ id }) => id === lineId);
    if (receipt.companyId !== book.company.id || Option.isNone(line)) {
      return yield* new BizError.NotFound({
        entity: StockReceipt.ENTITY,
        id: `${receiptId}/${lineId}`,
      });
    }
    yield* expecting(StockReceipt.ENTITY, receipt, ["posted"], "withdraw");
    const { variantId, lot, outcome } = line.value;
    const quantity = yield* acceptedOf(line.value);
    // What was held is where good stock is kept once it was looked at.
    const put = outcome === "held" ? Option.none() : line.value.locationId;

    return {
      line: {
        variantId,
        quantity,
        from: yield* placeOf(book, receipt.warehouseId, {
          outcome: "accepted",
          locationId: Option.orElse(Option.fromUndefinedOr(locationId), () => put),
        }),
        to,
        sourceLineId: lineId,
        ...(Option.isSome(lot) && { lot: lot.value }),
      } satisfies StockMove.Line,
      receivedOn: yield* Effect.transposeOption(
        Option.map(receipt.posted, ({ at }) => dateAt(book.company, at)),
      ),
    };
  });

  const ofStock = ({ variantId, quantity, warehouseId, locationId, lotId }: OfStock) => ({
    line: {
      variantId,
      quantity,
      from: placeIn(warehouseId, locationId),
      to,
      ...(lotId !== undefined && { lotId }),
    } satisfies StockMove.Line,
    receivedOn: Option.none(),
  });

  return {
    withdraw: Effect.fnUntraced(function* ({ source, goods }) {
      const companyId = yield* Tenancy.currentCompany;
      return yield* books.change(
        companyId,
        Effect.fnUntraced(function* (book) {
          const { line, receivedOn } = yield* goods.kind === "receipt"
            ? ofReceipt(book, goods)
            : Effect.succeed(ofStock(goods));
          const posting = yield* book.postValued({ kind: "issue", source, lines: [line] });
          yield* refuseIf(
            Array.some(posting.entries, ({ isProvisional }) => isProvisional),
            () => violation("cost-unknown", "It left before it came in, so its cost is a guess"),
          );
          yield* afterMoves(book, posting.moves);
          const lot = yield* Effect.transposeOption(
            Option.map(
              Option.flatMap(Array.head(posting.moves), ({ lotId }) => lotId),
              (id) => book.lots.get(id),
            ),
          );

          return {
            postingId: posting.id,
            on: book.today,
            cost: Money.make(
              BigDecimal.negate(
                BigDecimal.sumAll(Array.map(posting.entries, ({ total }) => total.amount)),
              ),
              book.company.baseCurrency,
            ),
            serialNumber: Option.map(
              Option.filter(Option.flatten(lot), ({ kind }) => kind === "serial"),
              ({ code }) => code,
            ),
            receivedOn,
          };
        }),
        (_book, withdrawn) => Effect.succeed(withdrawn),
      );
    }),
  };
};

/** What `Withdrawals` calls. */
export const withdrawals = Effect.map(dependencies, serviceOf);
