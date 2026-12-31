import { expect } from "vite-plus/test";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as StockEvent from "@thomasfosterau/effect-biz/inventory/StockEvent";
import {
  amountOf,
  first,
  inside,
  issue,
  levelsOf,
  need,
  newShelf,
  newProduct,
  newWarehouse,
  outside,
  post,
  promisesOf,
  quantity,
  receive,
  refusalOf,
  takeEvents,
  worthOf,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

export const stockSuite = <E>(storage: Storage<E>): void =>
  suite("Stock", storage, (test) => {
    test("moves are posted in the base unit, all of them or none, with one event", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        yield* receive(sydney, mug, "2", "48", { quantity: quantity("2", "DZN") });
        expect(yield* levelsOf(mug)).toEqual(["24 (0)"]);
        expect(yield* worthOf(mug)).toBe("24 worth 96");
        const line = { variantId: mug.variantId, from: inside(sydney), to: outside("customer") };
        expect(
          yield* refusalOf(
            post("issue", [
              { ...line, quantity: quantity("20") },
              { ...line, quantity: quantity("5") },
            ]),
          ),
        ).toBe("inventory.insufficient-stock");
        expect(yield* levelsOf(mug)).toEqual(["24 (0)"]);
        yield* post("issue", [
          { ...line, quantity: quantity("1") },
          { ...line, quantity: quantity("2") },
        ]);
        const events = yield* takeEvents(StockEvent);
        expect(events).toHaveLength(2);
        expect(events[1]?.payload).toMatchObject({ kind: "issue", moves: [{}, {}], negative: [] });
      }));

    test("stock may go below nothing only where the company allows it, and is flagged", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf({ negativeStock: "allow" });
        yield* receive(sydney, mug, "1");
        yield* issue(sydney, mug, "3");
        expect(yield* levelsOf(mug)).toEqual(["-2 (0)"]);
        const events = yield* takeEvents(StockEvent);
        expect(events[1]?.payload).toMatchObject({ negative: [{ variantId: mug.variantId }] });
      }));

    test("a posting is taken back once, and what had left comes back at its old worth", () =>
      Effect.gen(function* () {
        const stock = yield* Stock.Stock;
        const { sydney, mug } = yield* newShelf();
        yield* receive(sydney, mug, "5", "4");
        const gone = yield* issue(sydney, mug, "2");
        yield* receive(sydney, mug, "5", "10");
        yield* stock.reverse({ postingId: gone.id, reason: "mistake" });
        expect(yield* levelsOf(mug)).toEqual(["10 (0)"]);
        expect(yield* worthOf(mug)).toBe("10 worth 70");
        expect(yield* refusalOf(stock.reverse({ postingId: gone.id }))).toBe(
          "inventory.already-reversed",
        );
      }));

    test("the ledger says what there was at a moment, and the levels are what it comes to", () =>
      Effect.gen(function* () {
        const stock = yield* Stock.Stock;
        const companyId = yield* Tenancy.currentCompany;
        const { sydney, mug } = yield* newShelf();
        const scrap = { from: inside(sydney), to: inside(sydney, "scrap") };
        yield* receive(sydney, mug, "10");
        const before = yield* DateTime.now;
        yield* TestClock.adjust("1 day");
        yield* post("scrap", [{ variantId: mug.variantId, quantity: quantity("3"), ...scrap }]);
        const at = (moment?: DateTime.Utc) =>
          Effect.map(
            stock.asOf({
              companyId,
              variantIds: [mug.variantId],
              ...(moment !== undefined && { at: moment }),
            }),
            (held) => Array.map(held, ({ onHand }) => amountOf({ amount: onHand })).toSorted(),
          );
        expect(yield* at(before)).toEqual(["10"]);
        expect(yield* at()).toEqual(["3", "7"]);
        expect(yield* levelsOf(mug)).toEqual(["3 (0)", "7 (0)"]);
      }));

    test("availability is by warehouse, of what is picked from and not set aside", () =>
      Effect.gen(function* () {
        const stock = yield* Stock.Stock;
        const companyId = yield* Tenancy.currentCompany;
        const { sydney, mug } = yield* newShelf();
        const perth = yield* newWarehouse("PER");
        yield* receive(sydney, mug, "10");
        yield* receive(sydney, mug, "4", "4", { to: inside(sydney, "quality") });
        yield* receive(perth, mug, "1");
        yield* need(sydney, mug, "A", "3");
        yield* need(perth, mug, "B", "2");
        const found = yield* stock.availability({ companyId, variantIds: [mug.variantId] });
        const of = (id: string) =>
          first(Array.filter(found, ({ warehouseId }) => warehouseId === id));
        const show = (each: ReturnType<typeof of>) =>
          Array.map(
            [each.onHand, each.reserved, each.available, each.outgoing, each.projected],
            (amount) => amountOf({ amount }),
          );
        expect(show(of(sydney.id))).toEqual(["14", "3", "7", "3", "11"]);
        expect(show(of(perth.id))).toEqual(["1", "1", "0", "2", "-1"]);
      }));

    test("a serial number is one thing in one place", () =>
      Effect.gen(function* () {
        const { sydney } = yield* newShelf();
        const drill = yield* newSerial;
        const lot = { code: "SN-1" };
        expect(yield* refusalOf(receive(sydney, drill, "1"))).toBe("ValidationError");
        expect(yield* refusalOf(receive(sydney, drill, "2", "9", { lot }))).toBe(
          "inventory.serial-quantity",
        );
        yield* receive(sydney, drill, "1", "9", { lot });
        expect(yield* refusalOf(receive(sydney, drill, "1", "9", { lot }))).toBe(
          "inventory.serial-elsewhere",
        );
        yield* issue(sydney, drill, "1", { lot });
        expect(yield* refusalOf(issue(sydney, drill, "1", { lot }))).toBe(
          "inventory.serial-elsewhere",
        );
      }));

    test("what is set aside does not leave with anything else", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        yield* receive(sydney, mug, "5");
        yield* need(sydney, mug, "A", "4");
        expect(yield* refusalOf(issue(sydney, mug, "2"))).toBe("inventory.stock-reserved");
        yield* issue(sydney, mug, "1");
        expect(yield* promisesOf(mug)).toEqual(["A 4+0"]);
      }));
  });

const newSerial = Effect.suspend(() =>
  newProduct("Drill", { tracking: { mode: "serial", hasExpiry: false } }),
);
