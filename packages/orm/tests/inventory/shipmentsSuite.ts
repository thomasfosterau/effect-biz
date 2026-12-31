import { expect } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import type * as Shipment from "@thomasfosterau/effect-biz/inventory/Shipment";
import * as ShipmentEvent from "@thomasfosterau/effect-biz/inventory/ShipmentEvent";
import * as Shipments from "@thomasfosterau/effect-biz/inventory/Shipments";
import {
  amountOf,
  decimal,
  first,
  inside,
  issue,
  levelsOf,
  need,
  newProduct,
  newShelf,
  promisesOf,
  receive,
  refusalOf,
  some,
  takeEvents,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const jane = { partyId: "jane" };

/** What a pick list says, by location: `"A-1 3"`. */
const tasksOf = ({ tasks }: Shipment.PickList) =>
  Array.map(tasks, ({ location, quantity }) => `${location} ${amountOf(quantity)}`);

export const shipmentsSuite = <E>(storage: Storage<E>): void =>
  suite("Shipments", storage, (test) => {
    test("what is picked short leaves, and the rest goes with the next shipment", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        const shipments = yield* Shipments.Shipments;
        yield* receive(sydney, mug, "10");
        yield* need(sydney, mug, "A", "12");
        const { id, lines } = yield* shipments.create({
          warehouseId: sydney.id,
          documentIds: ["A"],
        });
        yield* shipments.start(id);
        yield* shipments.pick(id, {
          lines: [
            {
              lineId: first(lines).id,
              locationId: sydney.defaults.stock,
              quantity: decimal("7"),
            },
          ],
        });
        yield* shipments.pack(id);
        expect(yield* levelsOf(mug)).toEqual(["10 (10)"]);
        yield* takeEvents(ShipmentEvent);
        yield* shipments.ship(id, { carrier: "post", trackingNumber: "33ABC" });
        expect(yield* levelsOf(mug)).toEqual(["3 (3)"]);
        expect(yield* promisesOf(mug)).toEqual(["A 3+2 partially-fulfilled"]);
        const events = yield* takeEvents(ShipmentEvent);
        expect(events).toMatchObject([
          {
            type: "inventory.shipment.shipped",
            payload: { lines: [{ documentId: "A", documentLineId: "1", quantity: "7" }] },
          },
        ]);
        const note = yield* shipments.deliveryNote(id);
        expect(amountOf(first(note.lines).outstanding)).toBe("5");
        yield* shipments.deliver(id);
        const next = yield* shipments.create({ warehouseId: sydney.id, documentIds: ["A"] });
        expect(amountOf({ amount: first(next.lines).quantity })).toBe("3");
      }));

    test("a wave is picked in the order of the locations, and no shipment takes another's", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        const locations = yield* Locations.Locations;
        const shipments = yield* Shipments.Shipments;
        const aisle = (code: string) => locations.create({ warehouseId: sydney.id, code });
        const [firstLocation, secondLocation] = [yield* aisle("B-1"), yield* aisle("A-1")];
        yield* receive(sydney, mug, "3", "4", { to: inside(sydney, firstLocation) });
        yield* receive(sydney, mug, "3", "4", { to: inside(sydney, secondLocation) });
        yield* need(sydney, mug, "A", "4", {}, { recipient: jane });
        yield* need(sydney, mug, "B", "2", {}, { recipient: { partyId: "ken" } });
        const together = shipments.create({ warehouseId: sydney.id, documentIds: ["A", "B"] });
        expect(yield* refusalOf(together)).toBe("inventory.different-recipients");
        const one = yield* shipments.create({ warehouseId: sydney.id, documentIds: ["A"] });
        const again = shipments.create({ warehouseId: sydney.id, documentIds: ["A"] });
        expect(yield* refusalOf(again)).toBe("inventory.nothing-set-aside");
        const two = yield* shipments.create({ warehouseId: sydney.id, documentIds: ["B"] });
        const wave = yield* shipments.pickList([two.id, one.id]);
        expect(Array.map(tasksOf(wave), (task) => task.slice(0, 3)).toSorted()).toEqual(
          Array.map(tasksOf(wave), (task) => task.slice(0, 3)),
        );
        expect(wave.tasks).toHaveLength(3);
        yield* shipments.pick(one.id);
        const rest = yield* shipments.pickList([two.id, one.id]);
        expect(rest.tasks).toHaveLength(1);
        yield* shipments.cancel(two.id);
        yield* shipments.create({ warehouseId: sydney.id, documentIds: ["B"] });
      }));

    test("what is picked elsewhere leaves what was set aside to others", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        const locations = yield* Locations.Locations;
        const shipments = yield* Shipments.Shipments;
        const shelf = yield* locations.create({ warehouseId: sydney.id, code: "S-1" });
        yield* receive(sydney, mug, "2");
        yield* need(sydney, mug, "A", "2");
        yield* receive(sydney, mug, "2", "4", { to: inside(sydney, shelf) });
        const { id, lines } = yield* shipments.create({
          warehouseId: sydney.id,
          documentIds: ["A"],
        });
        yield* shipments.pick(id, {
          lines: [{ lineId: first(lines).id, locationId: shelf.id, quantity: decimal("2") }],
        });
        yield* shipments.pack(id);
        yield* shipments.ship(id);
        expect(yield* levelsOf(mug)).toEqual(["2 (0)"]);
        yield* issue(sydney, mug, "2");
      }));

    test("an order that goes out all at once waits for all of it", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        const shipments = yield* Shipments.Shipments;
        yield* receive(sydney, mug, "2");
        yield* need(sydney, mug, "A", "3", {}, { shipsComplete: true });
        const ship = shipments.create({ warehouseId: sydney.id, documentIds: ["A"] });
        expect(yield* refusalOf(ship)).toBe("inventory.ships-complete");
        yield* receive(sydney, mug, "1");
        expect((yield* ship).status).toBe("draft");
      }));

    test("a serial number leaves by its name, and the packages hold just what was picked", () =>
      Effect.gen(function* () {
        const { sydney } = yield* newShelf();
        const till = yield* newProduct("Till", { tracking: { mode: "serial", hasExpiry: false } });
        const shipments = yield* Shipments.Shipments;
        yield* receive(sydney, till, "1", "4", { lot: { code: "T-1" } });
        yield* need(sydney, till, "A", "1");
        const { id, lines } = yield* shipments.create({
          warehouseId: sydney.id,
          documentIds: ["A"],
        });
        const { id: lineId } = first(lines);
        const unnamed = shipments.pick(id, {
          lines: [{ lineId, locationId: sydney.defaults.stock, quantity: decimal("1") }],
        });
        expect(yield* refusalOf(unnamed)).toBe("inventory.lot-needed");
        const picked = yield* shipments.pick(id);
        some(first(first(picked.lines).picks).lotId);
        const packed = shipments.pack(id, { packages: [{ reference: "Box 1", contents: [] }] });
        expect(yield* refusalOf(packed)).toBe("inventory.not-as-picked");
        yield* shipments.pack(id);
        yield* shipments.ship(id);
        const note = yield* shipments.deliveryNote(id);
        expect(first(note.lines).lots).toEqual(["T-1"]);
        expect(yield* refusalOf(shipments.book(id, { carrier: "post", service: "x" }))).toBe(
          "inventory.not-packed",
        );
      }));
  });
