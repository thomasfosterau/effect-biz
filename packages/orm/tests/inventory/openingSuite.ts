import { expect } from "vite-plus/test";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as StockEvent from "@thomasfosterau/effect-biz/inventory/StockEvent";
import type * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import * as Valuations from "@thomasfosterau/effect-biz/inventory/Valuations";
import type * as Warehouse from "@thomasfosterau/effect-biz/inventory/Warehouse";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import {
  amountOf,
  day,
  issue,
  levelsOf,
  money,
  need,
  newProduct,
  newShelf,
  promisesOf,
  quantity,
  receive,
  refusalOf,
  takeEvents,
  type What,
  worthOf,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

/** Opens the current company's stock on the tenth day of the clock. */
const open = Effect.fnUntraced(function* (
  lines: ReadonlyArray<StockMove.OpeningLine>,
  on = day("1970-01-10"),
) {
  const stock = yield* Stock.Stock;
  return yield* stock.open({ companyId: yield* Tenancy.currentCompany, on, lines });
});

/** Some of a variant that was there, by what all of it is worth. */
const held = (
  { id: warehouseId }: Warehouse.Warehouse,
  { variantId }: What,
  amount: string,
  value: string,
  more: Partial<StockMove.OpeningLine> = {},
): StockMove.OpeningLine => ({
  variantId,
  warehouseId,
  quantity: quantity(amount),
  value: money(value),
  ...more,
});

export const openingSuite = <E>(storage: Storage<E>): void =>
  suite("Opening stock", storage, (test) => {
    Array.forEach(["fifo", "average", "standard"] as const, (method) => {
      test(`is worth what it is said to be, and no cent else, by ${method}`, () =>
        Effect.gen(function* () {
          yield* TestClock.adjust("20 days");
          const { sydney, mug } = yield* newShelf({ valuation: { method } });
          const plate = yield* newProduct("Plate");
          // A third of a cent each, and a price by the dozen.
          yield* open([
            held(sydney, mug, "3", "10"),
            {
              variantId: plate.variantId,
              warehouseId: sydney.id,
              quantity: quantity("2", "DZN"),
              unitCost: money("48.125"),
            },
          ]);
          expect(yield* worthOf(mug)).toBe("3 worth 10");
          expect(yield* worthOf(plate)).toBe("24 worth 96.25");
          const valuations = yield* Valuations.Valuations;
          const { total } = yield* valuations.report({
            companyId: yield* Tenancy.currentCompany,
          });
          expect(amountOf({ amount: total })).toBe("106.25");
        }));
    });

    test("it is there from the day it is as at, and not before", () =>
      Effect.gen(function* () {
        yield* TestClock.adjust("20 days");
        const stock = yield* Stock.Stock;
        const companyId = yield* Tenancy.currentCompany;
        const { sydney, mug } = yield* newShelf();
        yield* open([held(sydney, mug, "3", "10")]);
        const on = (at: string) =>
          Effect.map(
            stock.asOf({
              companyId,
              variantIds: [mug.variantId],
              at: DateTime.makeUnsafe(at),
            }),
            Array.length,
          );
        expect(yield* on("1970-01-08T12:00:00Z")).toBe(0);
        expect(yield* on("1970-01-10T12:00:00Z")).toBe(1);
        const events = yield* takeEvents(StockEvent);
        expect(events).toMatchObject([{ payload: { kind: "opening", moves: [{}] } }]);
      }));

    test("what came in first leaves first, in whatever order it is posted", () =>
      Effect.gen(function* () {
        yield* TestClock.adjust("20 days");
        const { sydney, mug } = yield* newShelf();
        yield* open([held(sydney, mug, "2", "20", { receivedOn: day("1970-01-08") })]);
        yield* open([
          held(sydney, mug, "1", "7", { receivedOn: day("1970-01-09") }),
          held(sydney, mug, "2", "10", { receivedOn: day("1970-01-02") }),
        ]);
        yield* issue(sydney, mug, "3");
        expect(yield* worthOf(mug)).toBe("2 worth 17");
      }));

    test("a standard cost that says otherwise is refused, and one that agrees is kept", () =>
      Effect.gen(function* () {
        yield* TestClock.adjust("20 days");
        const { sydney, mug } = yield* newShelf({ valuation: { method: "standard" } });
        yield* open([held(sydney, mug, "2", "10")]);
        expect(yield* refusalOf(open([held(sydney, mug, "2", "11")]))).toBe(
          "inventory.other-standard-cost",
        );
        yield* open([held(sydney, mug, "3", "15")]);
        expect(yield* worthOf(mug)).toBe("5 worth 25");
      }));

    test("nothing is there from the start of what has moved since", () =>
      Effect.gen(function* () {
        yield* TestClock.adjust("20 days");
        const { sydney, mug } = yield* newShelf();
        yield* receive(sydney, mug, "1");
        expect(yield* refusalOf(open([held(sydney, mug, "3", "10")]))).toBe(
          "inventory.stock-moved",
        );
        expect(yield* levelsOf(mug)).toEqual(["1 (0)"]);
      }));

    test("a posting that was wrong is taken back, and the right one made", () =>
      Effect.gen(function* () {
        yield* TestClock.adjust("20 days");
        const stock = yield* Stock.Stock;
        const { sydney, mug } = yield* newShelf();
        const { id: postingId } = yield* open([held(sydney, mug, "30", "10")]);
        yield* stock.reverse({ postingId });
        expect(yield* worthOf(mug)).toBe("0 worth 0");
        yield* open([held(sydney, mug, "3", "10")]);
        expect(yield* worthOf(mug)).toBe("3 worth 10");
      }));

    test("it is set aside for what was promised already", () =>
      Effect.gen(function* () {
        yield* TestClock.adjust("20 days");
        const { sydney, mug } = yield* newShelf();
        yield* need(sydney, mug, "A", "2");
        yield* open([held(sydney, mug, "3", "10")]);
        expect(yield* promisesOf(mug)).toEqual(["A 2+0"]);
      }));

    test("a line that can't be is refused, with the field that is wrong", () =>
      Effect.gen(function* () {
        yield* TestClock.adjust("20 days");
        const { sydney, mug } = yield* newShelf();
        const refused = (more: Partial<StockMove.OpeningLine>) =>
          Effect.flip(open([held(sydney, mug, "3", "10", more)]));
        const at = (field: string) => ({ issues: [{ path: ["lines", "0", field] }] });
        expect(yield* refused({ value: money("10.001") })).toMatchObject(at("value"));
        expect(yield* refused({ value: money("10", Currency.make("USD")) })).toMatchObject(
          at("value"),
        );
        expect(yield* refused({ receivedOn: day("1970-01-11") })).toMatchObject(at("receivedOn"));
        expect(yield* refusalOf(open([held(sydney, mug, "3", "10")], day("1971-01-01")))).toBe(
          "inventory.opening-to-come",
        );
      }));
  });
