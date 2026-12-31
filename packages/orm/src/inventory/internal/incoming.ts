/** Keeps what is on its way to warehouses, in a book's unit of work. */

import { type Book, rowsOf } from "./books.js";
import { InventoryStores } from "./stores.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as IncomingStock from "@thomasfosterau/effect-biz/inventory/IncomingStock";
import * as IncomingStockEvent from "@thomasfosterau/effect-biz/inventory/IncomingStockEvent";
import { Costing } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import { documents, fieldsOf, happened } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/** What keeps incoming stock. */
export const arrivalKeeping = Effect.map(
  Effect.all(
    {
      repository: InventoryStores.from("incoming"),
      recorder: EventRecorder.EventRecorder,
    },
    { concurrency: 1 },
  ),
  ({ repository, recorder }) => {
    const store = documents(IncomingStock.ENTITY, repository, recorder);

    const save = (
      current: IncomingStock.IncomingStock,
      change: Partial<Omit<IncomingStock.IncomingStock, "id" | "companyId" | "audit">>,
    ) => {
      const next = new IncomingStock.IncomingStock({ ...fieldsOf(current), ...change });
      return store.save(current, {
        next,
        events: [happened(IncomingStockEvent.Changed, IncomingStockEvent.payloadOf(next))],
      });
    };

    return {
      repository,
      /** Makes what a document is to bring so. */
      expect: Effect.fnUntraced(function* (
        book: Book,
        { supply, documentId, lines }: Omit<IncomingStock.ExpectInput, "companyId">,
      ) {
        const { id: companyId } = book.company;
        const there = yield* rowsOf((page) =>
          repository.find({ eq: { companyId, supply, documentId } }, page),
        );
        const wanted = Array.dedupeWith(lines, (left, right) => left.lineId === right.lineId);
        yield* Effect.forEach(
          Array.filter(
            there,
            (each) =>
              each.status === "expected" &&
              !Array.some(wanted, ({ lineId }) => lineId === each.lineId),
          ),
          (each) => save(each, { status: "closed" }),
          { concurrency: 1, discard: true },
        );
        return yield* Effect.forEach(
          wanted,
          Effect.fnUntraced(function* (line) {
            const product = yield* book.productOf(line.variantId);
            yield* book.warehouseOf(line.warehouseId);
            const { amount, unit } = yield* book.inBase(product, line.quantity);
            const { unitCost } = line;
            const said = {
              warehouseId: line.warehouseId,
              variantId: line.variantId,
              unit,
              quantity: amount,
              expectedOn: Option.fromUndefinedOr(line.expectedOn),
              unitCost:
                unitCost === undefined
                  ? Option.none()
                  : Option.map(
                      Decimal.divide(
                        BigDecimal.multiply(unitCost.amount, line.quantity.amount),
                        amount,
                        Costing.unitCostRounding,
                      ),
                      (each) => Money.make(each, unitCost.currency),
                    ),
            };
            const current = Array.findFirst(there, ({ lineId }) => lineId === line.lineId);
            const arrived = Option.match(current, {
              onNone: () => Decimal.zero,
              onSome: (each) => each.arrived,
            });
            const status = BigDecimal.isLessThan(arrived, amount) ? "expected" : "closed";
            if (Option.isSome(current)) return yield* save(current.value, { ...said, status });
            const next = new IncomingStock.IncomingStock({
              ...said,
              id: yield* book.generate(IncomingStock.IncomingId),
              companyId,
              supply,
              documentId,
              lineId: line.lineId,
              arrived,
              status,
              audit: yield* Audit.created,
            });
            return yield* store.insert({
              next,
              events: [happened(IncomingStockEvent.Changed, IncomingStockEvent.payloadOf(next))],
            });
          }),
          { concurrency: 1 },
        );
      }),
      /** Records what came of some that was expected, once for each. */
      arrive: Effect.fnUntraced(function* (
        those: ReadonlyArray<{
          readonly incoming: IncomingStock.IncomingStock;
          readonly quantity: BigDecimal.BigDecimal;
        }>,
      ) {
        yield* Effect.forEach(
          Array.dedupe(Array.map(those, ({ incoming }) => incoming)),
          (incoming) => {
            const arrived = BigDecimal.sum(
              incoming.arrived,
              BigDecimal.sumAll(
                Array.map(
                  Array.filter(those, (each) => each.incoming.id === incoming.id),
                  ({ quantity }) => quantity,
                ),
              ),
            );
            return save(incoming, {
              arrived,
              status: BigDecimal.isLessThan(arrived, incoming.quantity) ? "expected" : "closed",
            });
          },
          { concurrency: 1, discard: true },
        );
      }),
    };
  },
);
