import { expect } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Lot from "@thomasfosterau/effect-biz/inventory/Lot";
import * as Lots from "@thomasfosterau/effect-biz/inventory/Lots";
import {
  day,
  first,
  inside,
  issue,
  money,
  newProduct,
  newShelf,
  outside,
  post,
  quantity,
  receive,
  some,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

export const lotsSuite = <E>(storage: Storage<E>): void =>
  suite("Lots", storage, (test) => {
    test("a lot is traced through what was made of it, both ways", () =>
      Effect.gen(function* () {
        const lots = yield* Lots.Lots;
        const { sydney } = yield* newShelf();
        const tracking = { mode: "lot", hasExpiry: false } as const;
        const flour = yield* newProduct("Flour", { tracking });
        const bread = yield* newProduct("Bread", { tracking });
        const other = yield* receive(sydney, flour, "5", "1", { lot: { code: "F-2" } });
        const got = yield* receive(sydney, flour, "10", "1", { lot: { code: "F-1" } });
        yield* post(
          "production-consume",
          [
            {
              variantId: flour.variantId,
              quantity: quantity("4"),
              lot: { code: "F-1" },
              from: inside(sydney),
              to: outside("production"),
            },
          ],
          { source: { kind: "WorkOrder", id: "W-1" } },
        );
        const baked = yield* post(
          "production-output",
          [
            {
              variantId: bread.variantId,
              quantity: quantity("8"),
              lot: { code: "B-1" },
              from: outside("production"),
              to: inside(sydney),
              unitCost: money("2"),
            },
          ],
          { source: { kind: "WorkOrder", id: "W-1" } },
        );
        const sold = yield* issue(sydney, bread, "3", { lot: { code: "B-1" } });
        const lotOf = ({ moves }: typeof got): Lot.LotId => some(first(moves).lotId);
        const ids = (moves: ReadonlyArray<{ readonly id: string }>) =>
          Array.map(moves, ({ id }) => id).toSorted();
        const forward = yield* lots.trace(lotOf(got), "forward");
        expect(ids(forward.lots)).toEqual([lotOf(got), lotOf(baked)].toSorted());
        expect(ids(forward.moves)).toContain(first(sold.moves).id);
        const backward = yield* lots.trace(lotOf(baked), "backward");
        expect(ids(backward.moves)).toContain(first(got.moves).id);
        expect(ids(backward.moves)).not.toContain(first(other.moves).id);
      }));

    test("lots are found by when they expire", () =>
      Effect.gen(function* () {
        const lots = yield* Lots.Lots;
        const { variantId } = yield* newProduct("Milk", {
          tracking: { mode: "lot", hasExpiry: true },
        });
        const add = (code: string, expiresOn: string) =>
          lots.register({ variantId, code, expiresOn: day(expiresOn) });
        yield* add("A", "1970-02-01");
        yield* add("B", "1970-06-01");
        const { items } = yield* lots.find({ eq: { variantId }, expiresBy: day("1970-03-01") });
        expect(Array.map(items, ({ code }) => code)).toEqual(["A"]);
      }));
  });
