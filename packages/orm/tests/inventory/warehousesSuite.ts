import { expect } from "vite-plus/test";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import { inside, newShelf, newWarehouse, receive, refusalOf } from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

export const warehousesSuite = <E>(storage: Storage<E>): void =>
  suite("Warehouses", storage, (test) => {
    test("a warehouse starts with a location for each stage, and a code of its own", () =>
      Effect.gen(function* () {
        const locations = yield* Locations.Locations;
        const sydney = yield* newWarehouse("SYD");
        const { items } = yield* locations.find({ eq: { warehouseId: sydney.id } });
        expect(Array.map(items, ({ kind }) => kind).toSorted()).toEqual(
          [...Location.Kind.literals].toSorted(),
        );
        expect(yield* refusalOf(newWarehouse("syd"))).toBe("AlreadyExists");
      }));

    test("its defaults are locations of its own", () =>
      Effect.gen(function* () {
        const warehouses = yield* Warehouses.Warehouses;
        const locations = yield* Locations.Locations;
        const sydney = yield* newWarehouse("SYD");
        const perth = yield* newWarehouse("PER");
        const shelf = yield* locations.create({ warehouseId: sydney.id, code: "A" });
        expect(
          yield* refusalOf(warehouses.update(perth.id, { defaults: { stock: shelf.id } })),
        ).toBe("inventory.unknown-location");
        const { defaults } = yield* warehouses.update(sydney.id, {
          code: "SYD-1",
          defaults: { stock: shelf.id },
        });
        expect(defaults).toEqual({ ...sydney.defaults, stock: shelf.id });
        yield* locations.archive(sydney.defaults.stock);
      }));

    test("a subtree moves with what is in it, and never under itself", () =>
      Effect.gen(function* () {
        const locations = yield* Locations.Locations;
        const { id: warehouseId } = yield* newWarehouse("SYD");
        const add = (code: string, parentId?: Location.LocationId) =>
          locations.create({ warehouseId, code, ...(parentId !== undefined && { parentId }) });
        const firstLocation = yield* add("A");
        const secondLocation = yield* add("B");
        const shelf = yield* add("A-1", firstLocation.id);
        const bin = yield* add("A-1-1", shelf.id);
        yield* locations.move(shelf.id, Option.some(secondLocation.id));
        const { items } = yield* locations.find({ eq: { warehouseId } });
        expect(Location.pathOf(Location.treeOf(items), bin.id)).toEqual([
          bin.id,
          shelf.id,
          secondLocation.id,
        ]);
        expect(yield* refusalOf(locations.move(secondLocation.id, Option.some(bin.id)))).toBe(
          "inventory.location-cycle",
        );
      }));

    test("a location is archived once it is empty, and takes nothing after", () =>
      Effect.gen(function* () {
        const locations = yield* Locations.Locations;
        const { sydney, mug } = yield* newShelf();
        const shelf = yield* locations.create({ warehouseId: sydney.id, code: "A" });
        const line = { to: inside(sydney, shelf) };
        yield* receive(sydney, mug, "1", "4", line);
        expect(yield* refusalOf(locations.archive(shelf.id))).toBe("inventory.location-has-stock");
        const empty = yield* locations.create({ warehouseId: sydney.id, code: "B" });
        yield* locations.archive(empty.id);
        expect(
          yield* refusalOf(receive(sydney, mug, "1", "4", { to: inside(sydney, empty) })),
        ).toBe("inventory.location-archived");
        const warehouses = yield* Warehouses.Warehouses;
        expect(yield* refusalOf(warehouses.archive(sydney.id))).toBe(
          "inventory.warehouse-has-stock",
        );
        expect(sydney.companyId).toBe(yield* Tenancy.currentCompany);
      }));
  });
