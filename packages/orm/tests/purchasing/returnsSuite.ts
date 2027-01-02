/** Accepted goods that go back to the supplier, whatever stores their data. */
import { expect } from "vite-plus/test";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import type * as PurchaseReturn from "@thomasfosterau/effect-biz/purchasing/PurchaseReturn";
import * as PurchaseReturnEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseReturnEvent";
import * as PurchaseReturns from "@thomasfosterau/effect-biz/purchasing/PurchaseReturns";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PurchasingSubscriber from "../../src/purchasing/PurchasingSubscriber.ts";
import {
  as,
  at,
  first,
  handleAll,
  lineFor,
  newRange,
  quantity,
  refusalOf,
  sentOrder,
  show,
  takeEvents,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

/** Some of an order's line to send back, which is broken. */
const broken = (
  { id }: Pick<PurchaseOrder.OrderLine, "id">,
  amount: string,
  input: Partial<PurchaseReturn.LineInput> = {},
): PurchaseReturn.LineInput => ({
  lineId: id,
  quantity: quantity(amount),
  reason: "broken",
  ...input,
});

/** An order of ten mugs at 4 dollars and two dozen nibs at 24 a dozen, all of which came. */
const received = Effect.fnUntraced(function* () {
  const range = yield* newRange();
  const order = yield* sentOrder(range.clay, [lineFor(range.mug, "10"), lineFor(range.nib, "24")]);
  const [mugs, nibs] = [at(order, 0), at(order, 1)];
  yield* Receiving.Receiving.use((receiving) =>
    receiving.receive(order.id, {
      reference: "GR-1",
      lines: [
        { lineId: mugs.id, quantity: quantity("10") },
        { lineId: nibs.id, quantity: quantity("24") },
      ],
    }),
  );

  return { ...range, orderId: order.id, mugs, nibs };
});

/** How much of each line was accepted, went back, and is to be billed. */
const tallies = Effect.fnUntraced(function* (orderId: PurchaseOrder.PurchaseOrderId) {
  const { lines } = yield* Receiving.Receiving.use(({ matchData }) => matchData(orderId));

  return Array.map(lines, (line) =>
    Array.map([line.received, line.returned, line.toBill], BigDecimal.format),
  );
});

/** Registers the cases over one storage. */
export const returnsSuite = <Failure>(storage: Storage<Failure>): void =>
  suite("PurchaseReturns", storage, (test) => {
    test("takes what goes back off what is to be billed, once it is sent", () =>
      Effect.gen(function* () {
        const returns = yield* PurchaseReturns.PurchaseReturns;
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const { clay, orderId, mugs, nibs } = yield* received();
        const draft = yield* returns.create({ orderId, lines: [broken(mugs, "1")] });
        expect(draft).toMatchObject({ number: "RTS-0001", status: "draft", supplierId: clay });
        expect(draft.warehouseId).toEqual(Option.some("SYD"));
        const changed = yield* returns.update(draft.id, {
          lines: [broken(mugs, "3"), broken(nibs, "6", { reason: "wrong-item" })],
          supplierReference: Option.some("RMA 7"),
        });
        expect(Array.map(changed.lines, ({ credit }) => show(credit))).toEqual([
          "12 AUD",
          "12 AUD",
        ]);
        expect(show(changed.credit)).toBe("24 AUD");
        expect(yield* tallies(orderId)).toEqual([
          ["10", "0", "10"],
          ["2", "0", "2"],
        ]);

        const sent = yield* returns.send(draft.id);
        expect(sent.status).toBe("sent");
        expect(yield* tallies(orderId)).toEqual([
          ["10", "3", "7"],
          ["2", "0.5", "1.5"],
        ]);
        expect((yield* orders.get(orderId)).status).toBe("received");
        const events = yield* takeEvents(PurchaseReturnEvent);
        expect(Array.map(events, ({ type }) => type.replace("purchasing.return.", ""))).toEqual([
          "created",
          "updated",
          "sent",
        ]);
        expect(events[2]?.payload).toMatchObject({ orderId, lines: [{ reason: "broken" }, {}] });
      }));

    test("lets a replacement be received, and expects no credit for it", () =>
      Effect.gen(function* () {
        const returns = yield* PurchaseReturns.PurchaseReturns;
        const receiving = yield* Receiving.Receiving;
        const { orderId, mugs } = yield* received();
        const again = (reference: string, amount: string) =>
          receiving.receive(orderId, {
            reference,
            lines: [{ lineId: mugs.id, quantity: quantity(amount) }],
          });
        expect(yield* refusalOf(again("GR-2", "3"))).toBe("purchasing.more-than-ordered");
        const { id } = yield* returns.create({ orderId, lines: [broken(mugs, "3")] });
        const replaced = yield* returns.update(id, { resolution: "replacement" });
        expect([show(replaced.credit), first(replaced.lines).reason]).toEqual(["0 AUD", "broken"]);
        yield* returns.send(id);
        expect(yield* refusalOf(again("GR-2", "4"))).toBe("purchasing.more-than-ordered");
        yield* again("GR-2", "3");
        expect(first(yield* tallies(orderId))).toEqual(["13", "3", "10"]);
      }));

    test("refuses more than is still here, and what it is too late for", () =>
      Effect.gen(function* () {
        const returns = yield* PurchaseReturns.PurchaseReturns;
        const { clay, mug, orderId, mugs } = yield* received();
        const draft = (amount: string, input: Partial<PurchaseReturn.LineInput> = {}) =>
          returns.create({ orderId, lines: [broken(mugs, amount, input)] });
        expect(yield* refusalOf(draft("11"))).toBe("purchasing.more-than-accepted");
        expect(yield* refusalOf(draft("1", { quantity: quantity("1", "KGM") }))).toBe(
          "purchasing.unit-mismatch",
        );
        expect(yield* refusalOf(draft("1").pipe(as("lee")))).toBe("Forbidden");

        // Each alone is no more than there is.
        const [one, other] = [yield* draft("6"), yield* draft("6")];
        yield* returns.send(one.id);
        expect(yield* refusalOf(returns.send(other.id))).toBe("purchasing.more-than-accepted");
        expect((yield* returns.get(other.id)).status).toBe("draft");
        const given = yield* returns.cancel(other.id, "They kept them");
        expect(Option.flatMap(given.cancelled, ({ reason }) => reason)).toEqual(
          Option.some("They kept them"),
        );
        const late = Array.flatMap([one.id, other.id], (id) => [
          refusalOf(returns.send(id)),
          refusalOf(returns.update(id, {})),
          refusalOf(returns.cancel(id)),
        ]);
        expect(Array.dedupe(yield* Effect.all(late, { concurrency: 1 }))).toEqual([
          "InvalidTransition",
        ]);

        const unsent = yield* PurchaseOrders.PurchaseOrders.use((orders) =>
          orders.create({ supplierId: clay, lines: [lineFor(mug)] }),
        );
        const early = returns.create({
          orderId: unsent.id,
          lines: [broken(first(unsent.lines), "1")],
        });
        expect(yield* refusalOf(early)).toBe("InvalidTransition");
      }));

    test("finds returns, and names the supplier that is left after a merge", () =>
      Effect.gen(function* () {
        const returns = yield* PurchaseReturns.PurchaseReturns;
        const { clay, kiln, orderId, mugs } = yield* received();
        const { id } = yield* returns.create({ orderId, lines: [broken(mugs, "1")] });
        const sent = yield* returns.create({ orderId, lines: [broken(mugs, "2")] });
        yield* returns.send(sent.id);
        const found = (eq: NonNullable<PurchaseReturn.PurchaseReturnQuery["eq"]>) =>
          Effect.map(returns.find({ eq }), ({ items }) => Array.map(items, (each) => each.id));
        expect(yield* found({ status: "draft" })).toEqual([id]);
        expect(yield* found({ orderId })).toHaveLength(2);
        expect(yield* found({ supplierId: kiln })).toEqual([]);

        yield* Parties.Parties.use((parties) => parties.merge(kiln, [clay]));
        yield* handleAll(yield* PurchasingSubscriber.repointMerged);
        expect(yield* found({ supplierId: kiln })).toHaveLength(2);
      }));
  });
