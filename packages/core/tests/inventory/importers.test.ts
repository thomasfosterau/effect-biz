import { layer } from "@effect/vitest";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import * as OpeningStockImporter from "@thomasfosterau/effect-biz/inventory/OpeningStockImporter";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as WarehouseImporter from "@thomasfosterau/effect-biz/inventory/WarehouseImporter";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { expect } from "vite-plus/test";
import { as, AUD, company, money, quantity } from "../catalogue/fixtures.ts";
import { read, saved, wrongWith } from "../importing.fixtures.ts";
import { implementationOf, StandIn } from "../provider.fixtures.ts";

const services = Layer.mergeAll(
  Layer.effect(
    Products.Products,
    Effect.map(implementationOf<Products.Service>("Products"), Products.Products.of),
  ),
  Layer.effect(
    Company.CompanyRepository,
    Effect.map(
      implementationOf<Company.CompanyRepository["Service"]>("Companies"),
      Company.CompanyRepository.of,
    ),
  ),
  Layer.effect(Stock.Stock, Effect.map(implementationOf<Stock.Service>("Stock"), Stock.Stock.of)),
  Layer.effect(
    Warehouses.Warehouses,
    Effect.map(implementationOf<Warehouses.Service>("Warehouses"), Warehouses.Warehouses.of),
  ),
  Layer.effect(
    Locations.Locations,
    Effect.map(implementationOf<Locations.Service>("Locations"), Locations.Locations.of),
  ),
).pipe(Layer.provideMerge(StandIn.layer));

const uuid = (last: number) => `0190a6e4-1c2d-7abc-8def-00000000000${last}`;
const [id, variant, warehouse, location] = [uuid(1), uuid(2), uuid(3), uuid(4)] as const;
const answer = { id, baseCurrency: AUD, items: [{ id, baseUnit: "EA" }] };

layer(services)("importers of stock", (it) => {
  it.effect("bring in warehouses and locations, and change what the file has a column for", () =>
    Effect.gen(function* () {
      const warehouses = yield* WarehouseImporter.warehouses;
      const row = { code: "SYD", name: "Sydney" };
      const made = yield* saved(warehouses, row, { answer, isNew: true });
      expect([made.asked, made.given]).toEqual([["Warehouses.create"], [row]]);
      const changed = yield* saved(warehouses, row, { answer });
      expect(changed.given).toEqual([id, { name: "Sydney" }]);

      const locations = yield* WarehouseImporter.locations;
      const bin = { id: "b1", warehouse: "SYD", code: "B-1", isStorable: "no" };
      const ids = { warehouse, parent: location };
      const put = yield* saved(locations, bin, { ids, answer, isNew: true });
      expect(put.given).toEqual([
        { warehouseId: warehouse, parentId: location, code: "B-1", isStorable: false },
      ]);
      const unnamed = yield* saved(locations, { ...bin, name: "" }, { ids, answer });
      expect(unnamed.given).toEqual([id, { code: "B-1", isStorable: false, name: Option.none() }]);
      const matches = yield* Effect.forEach(
        [
          [warehouses, row],
          [locations, bin],
        ] as const,
        ([importer, cells]) =>
          Effect.flatMap(Effect.fromResult(read(importer, cells)), (reading) =>
            reading.match(ids).pipe(as("ana")),
          ),
        { concurrency: 1 },
      );
      expect(matches).toEqual([[id], [id]]);
    }),
  );

  it.effect("open stock in the company's currency and the product's own unit", () =>
    Effect.gen(function* () {
      const importer = yield* OpeningStockImporter.openingStock;
      const row = {
        on: "2026-07-01",
        variant: "MUG",
        warehouse: "SYD",
        quantity: "3",
        value: "10",
      };
      const ids = { variant, warehouse, location };
      const made = yield* saved(importer, row, { ids, answer, isNew: true });
      const line = {
        variantId: variant,
        warehouseId: warehouse,
        locationId: location,
        quantity: quantity("3"),
      };
      expect(made.given).toEqual([
        { companyId: company, on: "2026-07-01", lines: [{ ...line, value: money("10") }] },
      ]);
      const { value: _, ...unpriced } = row;
      const lot = { lot: "L-1", expiresOn: "2027-01-01" };
      const dated = yield* saved(
        importer,
        { ...unpriced, ...lot, unit: "XBX", unitCost: "2.5", receivedOn: "2026-06-01" },
        { ids, answer, isNew: true },
      );
      expect(dated.given).toEqual([
        {
          companyId: company,
          on: "2026-07-01",
          lines: [
            {
              ...line,
              quantity: quantity("3", "XBX"),
              lot: { code: "L-1", expiresOn: "2027-01-01" },
              unitCost: money("2.5"),
              receivedOn: "2026-06-01",
            },
          ],
        },
      ]);
      expect(wrongWith(importer, unpriced)).toEqual(["value"]);
      expect(wrongWith(importer, { ...row, expiresOn: "2027-01-01" })).toEqual(["lot"]);
    }),
  );
});
