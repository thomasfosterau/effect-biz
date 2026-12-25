import { expect } from "vite-plus/test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import * as Adjustments from "@thomasfosterau/effect-biz/inventory/Adjustments";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import * as InventorySubscriber from "../../src/inventory/InventorySubscriber.ts";
import * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
import * as StockAdjustment from "@thomasfosterau/effect-biz/inventory/StockAdjustment";
import * as StockTransferEvent from "@thomasfosterau/effect-biz/inventory/StockTransferEvent";
import * as Stocktake from "@thomasfosterau/effect-biz/inventory/Stocktake";
import * as Stocktakes from "@thomasfosterau/effect-biz/inventory/Stocktakes";
import * as Transfers from "@thomasfosterau/effect-biz/inventory/Transfers";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Purchasing from "../../../core/tests/purchasing/fixtures.ts";
import {
  amountOf,
  decimal,
  first,
  handleAll,
  issue,
  levelsOf,
  money,
  need,
  newProduct,
  newShelf,
  newWarehouse,
  promisesOf,
  quantity,
  receive,
  refusalOf,
  some,
  takeEvents,
  worthOf,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

/** Has Bo decide on what a correction waits for. */
const decide = (waiting: Parameters<typeof Purchasing.rule>[0], outcome: "approve" | "reject") =>
  Effect.andThen(
    Purchasing.rule(waiting, outcome),
    Effect.flatMap(InventorySubscriber.applyDecisions, handleAll),
  );

export const documentsSuite = <E>(storage: Storage<E>): void => {
  suite("Receipts", storage, (test) => {
    test("a receipt of an order brings what is still to come, at the order's price", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        const arrivals = yield* Arrivals.Arrivals;
        const receipts = yield* Receipts.Receipts;
        yield* need(sydney, mug, "A", "3");
        yield* arrivals.expect({
          companyId: yield* Tenancy.currentCompany,
          supply: "purchase-order",
          documentId: "PO-1",
          lines: [
            {
              lineId: "1",
              variantId: mug.variantId,
              warehouseId: sydney.id,
              quantity: quantity("10"),
              unitCost: money("4"),
            },
          ],
        });
        const origin = { kind: "purchase-order", id: "PO-1" } as const;
        const part = yield* receipts.create({
          warehouseId: sydney.id,
          origin,
          lines: [{ sourceLineId: "1", variantId: mug.variantId, quantity: quantity("4") }],
        });
        yield* receipts.post(part.id);
        expect(yield* promisesOf(mug)).toEqual(["A 3+0"]);
        const rest = yield* receipts.create({ warehouseId: sydney.id, origin });
        expect(amountOf(first(rest.lines).quantity)).toBe("6");
        yield* receipts.post(rest.id);
        expect(yield* worthOf(mug)).toBe("10 worth 40");
        expect(yield* refusalOf(receipts.create({ warehouseId: sydney.id, origin }))).toBe(
          "inventory.nothing-expected",
        );
        const { items } = yield* receipts.find({ originIds: ["PO-1"] });
        expect(items).toHaveLength(2);
      }));

    test("what is held waits for its inspection, and only the good ones are promised", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        const receipts = yield* Receipts.Receipts;
        yield* need(sydney, mug, "A", "9");
        const { id } = yield* receipts.create({
          warehouseId: sydney.id,
          lines: [
            {
              variantId: mug.variantId,
              quantity: quantity("5"),
              outcome: "held",
              unitCost: money("4"),
            },
            { variantId: mug.variantId, quantity: quantity("2"), outcome: "rejected" },
          ],
        });
        const { lines } = yield* receipts.post(id);
        const { id: lineId } = first(lines);
        expect(yield* levelsOf(mug)).toEqual(["5 (0)"]);
        yield* receipts.inspect(id, {
          lines: [{ lineId, accepted: decimal("3"), rejected: decimal("1") }],
        });
        expect(yield* promisesOf(mug)).toEqual(["A 3+6"]);
        const more = receipts.inspect(id, { lines: [{ lineId, accepted: decimal("2") }] });
        expect(yield* refusalOf(more)).toBe("inventory.more-than-held");
      }));
  });

  suite("Transfers", storage, (test) => {
    test("goods in transit are on their way to one warehouse and gone from the other", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        const perth = yield* newWarehouse("PER");
        const transfers = yield* Transfers.Transfers;
        yield* receive(sydney, mug, "5");
        yield* need(perth, mug, "A", "4");
        const { id } = yield* transfers.create({
          fromWarehouseId: sydney.id,
          toWarehouseId: perth.id,
          lines: [{ variantId: mug.variantId, quantity: quantity("6") }],
        });
        yield* transfers.confirm(id);
        const sent = yield* transfers.ship(id);
        expect(sent.status).toBe("in-transit");
        expect(yield* levelsOf(mug)).toEqual(["5 (0)"]);
        expect(yield* worthOf(mug)).toBe("5 worth 20");
        yield* takeEvents(StockTransferEvent);
        const { id: lineId } = first(sent.lines);
        yield* transfers.receive(id, {
          lines: [{ lineId, received: decimal("4"), missing: decimal("1") }],
        });
        const promised = yield* promisesOf(mug);
        expect(promised).toContain("A 4+0");
        expect(yield* worthOf(mug)).toBe("4 worth 16");
        const closed = yield* transfers.close(id);
        expect(closed.status).toBe("received");
        expect(Arr.map(yield* takeEvents(StockTransferEvent), ({ type }) => type)).toContain(
          "inventory.transfer.received",
        );
      }));

    test("a cancelled transfer gives back what was set aside", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        const perth = yield* newWarehouse("PER");
        const transfers = yield* Transfers.Transfers;
        yield* receive(sydney, mug, "5");
        const { id } = yield* transfers.create({
          fromWarehouseId: sydney.id,
          toWarehouseId: perth.id,
          lines: [{ variantId: mug.variantId, quantity: quantity("5") }],
        });
        yield* transfers.confirm(id);
        expect(yield* levelsOf(mug)).toEqual(["5 (5)"]);
        yield* transfers.cancel(id);
        expect(yield* levelsOf(mug)).toEqual(["5 (0)"]);
      }));
  });

  suite("Adjustments", storage, (test) => {
    const draft = Effect.fnUntraced(function* (changes: ReadonlyArray<readonly [string, string?]>) {
      const { sydney, mug } = yield* newShelf({ approveAbove: Option.some(money("20")) });
      yield* Purchasing.boApproves(StockAdjustment.ENTITY, "0");
      yield* receive(sydney, mug, "10");
      const adjustments = yield* Adjustments.Adjustments;
      const line = ([amount, cost]: readonly [string, string?]): StockAdjustment.LineInput => ({
        locationId: sydney.defaults.stock,
        variantId: mug.variantId,
        change: quantity(amount),
        ...(cost !== undefined && { unitCost: money(cost) }),
      });
      const { id } = yield* adjustments.create({
        warehouseId: sydney.id,
        reason: "damaged",
        lines: Arr.map(changes, line),
      });
      return { id, sydney, mug, adjustments, line };
    });

    test("a small one is posted at once, and takes what was set aside", () =>
      Effect.gen(function* () {
        const { id, sydney, mug, adjustments } = yield* draft([["-4"]]);
        yield* need(sydney, mug, "A", "8");
        const posted = yield* adjustments.submit(id);
        expect(posted.status).toBe("posted");
        expect(Option.map(posted.value, (each) => amountOf(each))).toEqual(Option.some("16"));
        expect(yield* levelsOf(mug)).toEqual(["6 (6)"]);
        expect(yield* promisesOf(mug)).toEqual(["A 6+2"]);
      }));

    test("a dear one waits for approval; rejected, it may be changed and sent again", () =>
      Effect.gen(function* () {
        const { id, mug, adjustments, line } = yield* draft([["-4"], ["1", "9"]]);
        yield* decide(yield* adjustments.submit(id), "reject");
        expect((yield* adjustments.get(id)).status).toBe("rejected");
        expect(yield* levelsOf(mug)).toEqual(["10 (0)"]);
        yield* adjustments.update(id, { lines: [line(["-6"])] });
        yield* decide(yield* adjustments.submit(id), "approve");
        expect((yield* adjustments.get(id)).status).toBe("posted");
        expect(yield* levelsOf(mug)).toEqual(["4 (0)"]);
      }));
  });

  suite("Stocktakes", storage, (test) => {
    test("what moved since it was opened stays moved, and the difference is put right", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        const nib = yield* newProduct("Nib");
        const stocktakes = yield* Stocktakes.Stocktakes;
        yield* receive(sydney, mug, "10");
        yield* receive(sydney, nib, "1");
        const locationId = sydney.defaults.stock;
        const opened = yield* stocktakes.open({ warehouseId: sydney.id, isBlind: true });
        expect(Arr.map(opened.lines, ({ expected }) => expected)).toEqual([
          Option.none(),
          Option.none(),
        ]);
        const count = ({ variantId }: typeof mug, amount: string) =>
          stocktakes.count(opened.id, {
            lines: [{ locationId, variantId, quantity: quantity(amount) }],
          });
        yield* count(mug, "9");
        yield* issue(sydney, mug, "3");
        expect(yield* refusalOf(stocktakes.submit(opened.id))).toBe("inventory.not-counted");
        yield* count(nib, "1");
        const posted = yield* stocktakes.submit(opened.id);
        expect(
          Arr.map(posted.lines, (line) => amountOf({ amount: some(Stocktake.varianceOf(line)) })),
        ).toEqual(expect.arrayContaining(["-1", "0"]));
        expect(yield* levelsOf(mug)).toEqual(["6 (0)"]);
        expect(yield* levelsOf(nib)).toEqual(["1 (0)"]);
      }));

    test("what nobody expected is added", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        const lid = yield* newProduct("Lid", { tracking: { mode: "lot", hasExpiry: false } });
        const stocktakes = yield* Stocktakes.Stocktakes;
        yield* receive(sydney, lid, "1", "4", { lot: { code: "L-1" } });
        yield* receive(sydney, mug, "1");
        const { id } = yield* stocktakes.open({
          warehouseId: sydney.id,
          variantIds: [mug.variantId],
        });
        yield* stocktakes.count(id, {
          lines: [
            {
              locationId: sydney.defaults.stock,
              variantId: lid.variantId,
              lot: { code: "L-2" },
              quantity: quantity("2"),
            },
          ],
        });
        yield* stocktakes.submit(id, { leaveUncounted: true });
        expect(yield* levelsOf(lid)).toEqual(["1 (0)", "2 (0)"]);
        expect(yield* levelsOf(mug)).toEqual(["1 (0)"]);
      }));

    test("a cycle opens what is due by its class, and not what is open already", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        const nib = yield* newProduct("Nib");
        const stocktakes = yield* Stocktakes.Stocktakes;
        yield* receive(sydney, mug, "100");
        yield* receive(sydney, nib, "100", "1");
        yield* issue(sydney, mug, "50");
        yield* issue(sydney, nib, "1");
        const cycle = { warehouseId: sydney.id, every: { a: 7, b: 30, c: 90 }, limit: 10 };
        const locationId = sydney.defaults.stock;
        const all = some(yield* stocktakes.openDue(cycle));
        expect(all.lines).toHaveLength(2);
        expect(yield* stocktakes.openDue(cycle)).toEqual(Option.none());
        yield* stocktakes.count(all.id, {
          lines: [
            { locationId, variantId: mug.variantId, quantity: quantity("50") },
            { locationId, variantId: nib.variantId, quantity: quantity("99") },
          ],
        });
        yield* stocktakes.submit(all.id);
        yield* TestClock.adjust("8 days");
        const due = some(yield* stocktakes.openDue(cycle));
        expect(Arr.map(due.lines, ({ variantId }) => variantId)).toEqual([mug.variantId]);
      }));
  });
};
