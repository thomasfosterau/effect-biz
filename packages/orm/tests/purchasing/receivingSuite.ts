/** What arrives of orders and is billed, whatever stores their data. */
import { expect } from "vite-plus/test";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as MatchData from "@thomasfosterau/effect-biz/purchasing/MatchData";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseOrderEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderEvent";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as PurchasingSubscriber from "../../src/purchasing/PurchasingSubscriber.ts";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import {
  as,
  at,
  handleAll,
  hoursOf,
  lineFor,
  money,
  newRange,
  quantity,
  refusalOf,
  sentOrder,
  show,
  takeEvents,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

type Line = Pick<PurchaseOrder.OrderLine, "id">;

const some = ({ id }: Line, amount: string, code = "EA") => ({
  lineId: id,
  quantity: quantity(amount, code),
});

const bill = ({ id }: Line, amount: string, price: string, code = "EA") => ({
  ...some({ id }, amount, code),
  amount: money(price),
});

/** How much of a line was ordered, accepted, held, rejected, billed, and is to be billed. */
const tally = (line: MatchData.MatchLine) =>
  Array.map(
    [line.ordered.amount, line.received, line.held, line.rejected, line.billed, line.toBill],
    BigDecimal.format,
  );

/** What the host's warehouse and accounts say of an order. */
const { lines: receivedLines } = PurchaseOrder.ReceiveInput.fields;
const Delivered = DomainEvent.make(
  "test.warehouse.delivered",
  Schema.Struct({
    receiptId: Schema.String,
    orderId: PurchaseOrder.PurchaseOrderId,
    lines: receivedLines,
  }),
);
const Charged = DomainEvent.make(
  "test.accounts.charged",
  Schema.Struct({
    billId: Schema.String,
    orderId: PurchaseOrder.PurchaseOrderId,
    lines: PurchaseOrder.BillInput.fields.lines,
  }),
);

const recordReceipts = PurchasingSubscriber.recordReceipts(
  "test.record-receipts",
  [Delivered],
  ({ payload: { receiptId, orderId, lines } }) => [{ orderId, reference: receiptId, lines }],
);
const recordBills = PurchasingSubscriber.recordBills(
  "test.record-bills",
  [Charged],
  ({ payload: { billId, orderId, lines } }) => [{ orderId, reference: billId, lines }],
);

const say = (event: Parameters<EventRecorder.EventRecorder["Service"]["record"]>[0]) =>
  UnitOfWork.UnitOfWork.use((unitOfWork) =>
    UnitOfWork.within(
      unitOfWork,
      EventRecorder.EventRecorder.use((recorder) => recorder.record(event)),
    ),
  );

/** Registers the cases over one storage. */
export const receivingSuite = <Failure>(storage: Storage<Failure>): void =>
  suite("Receiving", storage, (test) => {
    test("adds up several deliveries, an inspection and a rejection", () =>
      Effect.gen(function* () {
        const receiving = yield* Receiving.Receiving;
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const { clay, mug, nib } = yield* newRange();
        const { id, lines } = yield* sentOrder(clay, [lineFor(mug, "100"), lineFor(nib, "24")]);
        const [mugs, nibs] = [at({ lines }, 0), at({ lines }, 1)];
        yield* takeEvents(PurchaseOrderEvent);

        yield* receiving.receive(id, {
          reference: "GR-1",
          lines: [
            some(mugs, "40"),
            { ...some(mugs, "10"), outcome: "held", reason: "chipped" },
            // Eighteen nibs are a box and a half.
            some(nibs, "18"),
          ],
        });
        const first = yield* receiving.matchData(id);
        expect(first.status).toBe("partially-received");
        expect(Array.map(first.lines, tally)).toEqual([
          ["100", "40", "10", "0", "0", "40"],
          ["2", "1.5", "0", "0", "0", "1.5"],
        ]);

        yield* receiving.inspect(id, {
          reference: "QC-1",
          lines: [some(mugs, "7"), { ...some(mugs, "3"), outcome: "rejected", reason: "broken" }],
        });
        yield* receiving.receive(id, {
          reference: "GR-2",
          lines: [
            some(mugs, "50"),
            { ...some(mugs, "2"), outcome: "rejected", reason: "wrong-item" },
            some(nibs, "6"),
          ],
        });
        const second = yield* receiving.matchData(id);
        expect(Array.map(second.lines, tally)).toEqual([
          ["100", "97", "0", "5", "0", "97"],
          ["2", "2", "0", "0", "0", "2"],
        ]);
        expect(second.status).toBe("partially-received");

        // The supplier sends three more for those that went back.
        yield* receiving.receive(id, { reference: "GR-3", lines: [some(mugs, "3")] });
        expect((yield* orders.get(id)).status).toBe("received");

        const events = yield* takeEvents(PurchaseOrderEvent);
        expect(Array.map(events, ({ type }) => type.replace("purchasing.order.", ""))).toEqual([
          "received",
          "received",
          "return-requested",
          "received",
          "return-requested",
          "received",
        ]);
        expect(events[4]?.payload).toMatchObject({
          reference: "GR-2",
          lines: [{ lineId: mugs.id, quantity: { amount: "2", unit: "EA" }, reason: "wrong-item" }],
        });
      }));

    test("counts each reference once, and refuses more than there is", () =>
      Effect.gen(function* () {
        const receiving = yield* Receiving.Receiving;
        const { clay, mug } = yield* newRange();
        const { id, lines } = yield* sentOrder(clay, [lineFor(mug, "10"), hoursOf("3")]);
        const [mugs, hours] = [at({ lines }, 0), at({ lines }, 1)];
        const receive = (reference: string, line: ReturnType<typeof some>) =>
          receiving.receive(id, { reference, lines: [line] });
        yield* receive("GR-1", some(mugs, "6"));
        const again = yield* receive("GR-1", some(mugs, "6"));
        expect([BigDecimal.format(at(again, 0).received), again.receipts.length]).toEqual(["6", 1]);
        expect(yield* refusalOf(receive("GR-2", some(mugs, "5")))).toBe(
          "purchasing.more-than-ordered",
        );
        expect(yield* refusalOf(receive("GR-2", some(mugs, "1", "KGM")))).toBe(
          "purchasing.unit-mismatch",
        );
        expect(
          yield* refusalOf(receiving.inspect(id, { reference: "QC-1", lines: [some(mugs, "1")] })),
        ).toBe("purchasing.more-than-held");
        expect(
          yield* refusalOf(
            receiving.receive(id, {
              reference: "GR-2",
              lines: [{ ...some(mugs, "1"), outcome: "rejected" }],
            }),
          ),
        ).toBe("ValidationError");
        // Work is received on the order itself.
        yield* receive("WO-1", some(hours, "3", "HUR"));
        yield* receive("GR-2", some(mugs, "4"));
        expect((yield* receiving.matchData(id)).status).toBe("received");
        expect(yield* refusalOf(receiving.matchData(id).pipe(as("lee")))).toBe("Forbidden");
      }));

    test("flags what is billed beyond what was accepted, and takes credits off", () =>
      Effect.gen(function* () {
        const receiving = yield* Receiving.Receiving;
        const { clay, mug } = yield* newRange();
        const { id, lines } = yield* sentOrder(clay, [lineFor(mug, "10")]);
        const mugs = at({ lines }, 0);
        yield* receiving.receive(id, { reference: "GR-1", lines: [some(mugs, "6")] });
        yield* takeEvents(PurchaseOrderEvent);
        const charge = (reference: string, amount: string, price: string) =>
          receiving.recordBill(id, { reference, lines: [bill(mugs, amount, price)] });
        yield* charge("BILL-1", "6", "24");
        yield* charge("BILL-1", "6", "24");
        expect((yield* receiving.matchData(id)).isOverBilled).toBe(false);
        yield* charge("BILL-2", "4", "18");
        const over = yield* receiving.matchData(id);
        expect(over.isOverBilled).toBe(true);
        expect([tally(at(over, 0)), show(at(over, 0).billedAmount)]).toEqual([
          ["10", "6", "0", "0", "10", "0"],
          "42 AUD",
        ]);
        yield* receiving.recordBill(id, {
          kind: "credit",
          reference: "BILL-2",
          lines: [bill(mugs, "4", "18")],
        });
        expect(yield* receiving.matchData(id)).toMatchObject({ isOverBilled: false });
        const types = Array.map(yield* takeEvents(PurchaseOrderEvent), ({ type }) => type);
        expect(types).toEqual([
          "purchasing.order.billed",
          "purchasing.order.billed",
          "purchasing.order.over-billed",
          "purchasing.order.billed",
        ]);
      }));

    test("reports what was received and is not billed, with its share of the freight", () =>
      Effect.gen(function* () {
        const receiving = yield* Receiving.Receiving;
        const { clay, kiln, mug, nib } = yield* newRange();
        const first = yield* sentOrder(clay, [
          { ...lineFor(mug, "10"), freight: money("20") },
          lineFor(nib, "24"),
        ]);
        const second = yield* sentOrder(kiln, [lineFor(mug, "2")]);
        yield* sentOrder(kiln, [lineFor(mug, "3")]);
        yield* receiving.receive(first.id, {
          reference: "GR-1",
          lines: [some(at(first, 0), "5"), some(at(first, 1), "24")],
        });
        yield* receiving.recordBill(first.id, {
          reference: "BILL-1",
          lines: [bill(at(first, 1), "2", "48", "DZN")],
        });
        yield* receiving.receive(second.id, {
          reference: "GR-2",
          lines: [some(at(second, 0), "2")],
        });
        const report = yield* receiving.receivedNotBilled();
        expect(
          Array.map(report.items, ({ orderId, lines, total }) => [
            orderId === first.id ? "first" : "second",
            Array.map(lines, ({ quantity: amount }) => show(amount)),
            show(total),
          ]),
        ).toEqual([
          // Five mugs at 4 dollars, and half of the freight.
          ["first", ["5 EA"], "30 AUD"],
          ["second", ["2 EA"], "10 AUD"],
        ]);
        const kilns = yield* receiving.receivedNotBilled({ supplierId: kiln });
        expect(Array.map(kilns.items, ({ orderId }) => orderId)).toEqual([second.id]);
        yield* receiving.recordBill(second.id, {
          reference: "BILL-2",
          lines: [bill(at(second, 0), "2", "10")],
        });
        expect((yield* receiving.receivedNotBilled({ supplierId: kiln })).items).toEqual([]);
      }));

    test("records what the warehouse and the accounts say, even when it is too much", () =>
      Effect.gen(function* () {
        const receiving = yield* Receiving.Receiving;
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const { clay, mug } = yield* newRange();
        const { id: orderId, lines } = yield* sentOrder(clay, [lineFor(mug, "10")]);
        const mugs = at({ lines }, 0);
        const deliver = (receiptId: string, version: number) =>
          say(
            Delivered.of({
              aggregate: { kind: "GoodsReceipt", id: receiptId, version },
              payload: { receiptId, orderId, lines: [some(mugs, "12")] },
            }),
          );
        yield* deliver("GR-1", 1);
        yield* deliver("GR-1", 2);
        yield* handleAll(yield* recordReceipts);
        yield* say(
          Charged.of({
            aggregate: { kind: "Bill", id: "BILL-1", version: 1 },
            payload: { billId: "BILL-1", orderId, lines: [bill(mugs, "12", "48")] },
          }),
        );
        yield* handleAll(yield* recordBills);
        const found = yield* receiving.matchData(orderId);
        expect(tally(at(found, 0))).toEqual(["10", "12", "0", "0", "12", "0"]);
        expect((yield* orders.close(orderId)).status).toBe("closed");
        // A credit note may still come once the order is closed.
        yield* receiving.recordBill(orderId, {
          kind: "credit",
          reference: "CN-1",
          lines: [bill(mugs, "2", "8")],
        });
        expect((yield* orders.get(orderId)).hasUnbilled).toBe(true);
      }));
  });
