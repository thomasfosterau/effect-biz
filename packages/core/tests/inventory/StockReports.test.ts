/** Unit: what a move adds to the report of what moved. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import { expect } from "vite-plus/test";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Location from "../../src/inventory/Location.ts";
import * as StockMove from "../../src/inventory/StockMove.ts";
import type * as StockRecord from "../../src/inventory/StockRecord.ts";
import * as StockReports from "../../src/inventory/StockReports.ts";
import * as Warehouse from "../../src/inventory/Warehouse.ts";
import { day, quantity } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const idOf = (last: string) => `0190a6e4-1c2d-7abc-8def-${last.padStart(12, "0")}`;
const shelf = (warehouse: string, location: string): StockRecord.Place => ({
  _tag: "Location",
  warehouseId: Warehouse.WarehouseId.make(idOf(warehouse)),
  locationId: Location.LocationId.make(idOf(location)),
});
const supplier: StockRecord.Place = { _tag: "Outside", outside: "supplier" };
const customer: StockRecord.Place = { _tag: "Outside", outside: "customer" };

it.effect("a move counts where it leaves a warehouse, and where it enters one", () =>
  Effect.gen(function* () {
    const sample = yield* sampleOf(StockMove.StockMove);
    const shown = (from: StockRecord.Place, to: StockRecord.Place) =>
      Array.map(
        StockReports.factsOf(
          new StockMove.StockMove({ ...fieldsOf(sample), quantity: quantity("3"), from, to }),
          day("2027-01-31"),
        ),
        (fact) => [
          fact.warehouseId.slice(-1),
          fact.month,
          ...Array.map([fact.in, fact.out, fact.change], BigDecimal.format),
        ],
      );

    expect(shown(supplier, shelf("1", "1"))).toEqual([["1", "2027-01", "3", "0", "3"]]);
    expect(shown(shelf("1", "1"), customer)).toEqual([["1", "2027-01", "0", "3", "-3"]]);
    expect(shown(shelf("1", "1"), shelf("2", "2"))).toEqual([
      ["1", "2027-01", "0", "3", "-3"],
      ["2", "2027-01", "3", "0", "3"],
    ]);
    // From one shelf to another of the same warehouse, it neither leaves nor enters.
    expect(shown(shelf("1", "1"), shelf("1", "2"))).toEqual([]);
  }),
);
