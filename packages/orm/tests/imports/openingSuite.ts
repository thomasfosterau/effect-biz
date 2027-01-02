import { layer } from "@effect/vitest";
import * as ImportJobs from "@thomasfosterau/effect-biz/imports/ImportJobs";
import * as OpeningStockImporter from "@thomasfosterau/effect-biz/inventory/OpeningStockImporter";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as Valuations from "@thomasfosterau/effect-biz/inventory/Valuations";
import * as WarehouseImporter from "@thomasfosterau/effect-biz/inventory/WarehouseImporter";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as O from "effect/Order";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import type { On } from "../databases.ts";
import { amountOf, configure, inCompany, newWarehouse } from "../inventory/fixtures.ts";
import { checked, problemsOf } from "./fixtures.ts";
import { moved, run, servicesOn, wrong } from "./goods.fixtures.ts";

const HEAD = "on,variant,warehouse,location,lot,quantity,unit,unitCost,value,receivedOn";

const file = [
  HEAD,
  "1970-01-10,MUG,SYD,,,3,,,10,1970-01-05",
  "1970-01-10,MUG,SYD,syd-a-1,,2,XBX,40.005,,1970-01-02",
  "1970-01-10,MUG,PER,,,7,,,23.33,",
  "1970-01-10,PLATE,SYD,,LOT-1,4,,2.5,,",
  "1970-01-10,PLATE,SYD,,LOT-2,1,,2.5,,",
];

/** What the stock of each variant is worth, and all of it. */
const worth = Effect.fnUntraced(function* () {
  const { lines, total } = yield* Valuations.Valuations.use(({ report }) =>
    Effect.flatMap(Tenancy.currentCompany, (companyId) => report({ companyId })),
  );

  return {
    each: Array.sort(
      Array.map(
        lines,
        ({ quantity, value }) =>
          `${amountOf({ amount: quantity })} worth ${amountOf({ amount: value })}`,
      ),
      O.String,
    ),
    total: amountOf({ amount: total }),
  };
});

/** Bringing in what is in stock, on one database. */
export const openingSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`imports of stock, ${name}`, (it) => {
    Array.forEach(["fifo", "average"] as const, (method) => {
      it.effect(`is worth what the file says, for each variant and in all, by ${method}`, (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          yield* TestClock.adjust("20 days");
          yield* configure({ valuation: { method } });
          yield* moved();
          const counts = yield* run(OpeningStockImporter.NAME, ...file);
          expect(counts).toEqual({ created: 5, updated: 0, skipped: 0, failed: 0 });
          // 10 + 2 × 40.005 + 23.33, and 5 × 2.5.
          const expected = { each: ["34 worth 113.34", "5 worth 12.5"], total: "125.84" };
          expect(yield* worth()).toEqual(expected);

          // A second run posts nothing again.
          const again = yield* run(OpeningStockImporter.NAME, ...file);
          expect(again).toEqual({ created: 0, updated: 0, skipped: 5, failed: 0 });
          expect(yield* worth()).toEqual(expected);
          const { items } = yield* Stock.Stock.use((stock) => stock.levels({}));
          expect(
            Array.sort(
              Array.map(items, ({ onHand }) => amountOf({ amount: onHand })),
              O.String,
            ),
          ).toEqual(["1", "24", "3", "4", "7"]);
        }).pipe(inCompany),
      );
    });

    it.effect("is worth what the file says by standard, or the row is refused", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* TestClock.adjust("20 days");
        yield* configure({ valuation: { method: "standard" } });
        yield* moved();
        const rows = [HEAD, "1970-01-10,MUG,SYD,,,3,,4,,", "1970-01-10,MUG,PER,,,2,,,8,"];
        yield* run(OpeningStockImporter.NAME, ...rows);
        expect(yield* worth()).toEqual({ each: ["5 worth 20"], total: "20" });
        expect(
          yield* wrong(OpeningStockImporter.NAME, HEAD, "1970-01-10,MUG,SYD,syd-a-1,,1,,5,,"),
        ).toEqual([[2, "", "inventory.other-standard-cost"]]);
      }).pipe(inCompany),
    );

    it.effect("says which column of which row can't be brought in", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* TestClock.adjust("20 days");
        yield* configure();
        yield* moved();
        expect(
          yield* wrong(
            OpeningStockImporter.NAME,
            HEAD,
            "1970-01-10,MUG,SYD,,,3,,4,12,",
            "1970-01-10,MUG,PER,,,3,,,12.001,",
            "1970-01-10,MUG,NOWHERE,,,3,,4,,",
            "1970-01-10,PLATE,SYD,,,3,,4,,",
            "1970-01-10,PLATE,PER,,LOT-9,3,,4,,1970-01-11",
            "1970-02-10,PLATE,PER,,LOT-8,3,,4,,",
            "1970-01-10,MUG,SYD,syd-a,,3,,4,,",
          ),
        ).toEqual([
          [2, "value", "imports.invalid-value"],
          [3, "value", "imports.invalid-value"],
          [4, "warehouse", "imports.unknown-reference"],
          [5, "lot", "imports.invalid-value"],
          [6, "receivedOn", "imports.invalid-value"],
          [7, "", "inventory.opening-to-come"],
          [8, "", "inventory.location-not-storable"],
        ]);
      }).pipe(inCompany),
    );

    it.effect("asks whether a warehouse whose code is here is the same one", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { id } = yield* newWarehouse("SYD");
        const { id: jobId } = yield* checked("code,name\nSYD,Main store", {
          importer: WarehouseImporter.NAME,
        });
        expect(yield* problemsOf(jobId)).toEqual([[2, "", "imports.likely-match"]]);
        const jobs = yield* ImportJobs.ImportJobs;
        yield* jobs.choose(jobId, {
          choices: [{ line: 2, choice: { _tag: "Join", entityId: id } }],
        });
        yield* jobs.check(jobId);
        yield* jobs.commit(jobId);
        const warehouse = yield* Warehouses.Warehouses.use((service) => service.get(id));
        expect(warehouse.name).toBe("Main store");
        const bins = ["id,warehouse,code,name", "b1,SYD,B-1,First"];
        yield* run(WarehouseImporter.LOCATIONS, ...bins);
        const changed = yield* run(WarehouseImporter.LOCATIONS, bins[0] ?? "", "b1,SYD,B-2,");
        expect(changed).toEqual({ created: 0, updated: 1, skipped: 0, failed: 0 });
      }).pipe(inCompany),
    );
  });
